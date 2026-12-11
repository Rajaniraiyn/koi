// An AI SDK chat whose state is nsh signals: reading `messages`, `status` or `error` is tracked.
//
// A reply streams dozens of chunks a second into this state, and every view reads it, so:
// - Parts are shared structurally (`keep`): a part that did not change stays the very object it was, so its view never updates.
// - Messages are published at most once per `streamThrottle` while a reply streams (`publisher`).
// - What waits is published before anything that ends or starts a stretch of streaming, so a turn never ends short of its last words.
// - A view that throws while it updates is logged (`isolated`), never breaking the turn it streams.
import { AbstractChat, type ChatState, type ChatStatus, type ChatTransport, readUIMessageStream } from "ai";
import { batch, signal } from "nsh";
import { provideStructuredClone } from "../upstream/structured-clone";
import { busy } from "./busy";
import { noteChange } from "./changes";
import { ChatIndex } from "./chat-index";
import { type AgentChunk, type AgentMessage, dataSchemas, holderOf, metadataSchema } from "./messages";

/** Ms a streaming reply's changes wait at most before its views see them (the AI SDK React binding's `experimental_throttle`). */
const streamThrottle = 50;

/** Whether two parts hold the same values, key by key. */
function same(a: object, b: object) {
  let keys = 0;
  for (const key in b) {
    if (Reflect.get(a, key) !== Reflect.get(b, key)) return false;
    keys++;
  }
  for (const _ in a) keys--;
  return keys === 0;
}

/** `message` as a copy that shares every unchanged part with `before`, the copy it replaces (the SDK edits parts' fields in place). */
function keep(message: AgentMessage, before?: AgentMessage): AgentMessage {
  const prior = before?.id === message.id ? before.parts : [];
  return { ...message, parts: message.parts.map((part, index) => (prior[index] && same(prior[index], part) ? prior[index] : { ...part })) };
}

function isolated(run: () => void) {
  try {
    run();
  } catch (error) {
    console.error("A chat view failed:", error);
  }
}

/** Runs `publish` now, or `soon`: at most once per `throttle` ms (0: at once); `flush` runs what waits. */
function publisher(publish: () => void, throttle: number) {
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const now = () => {
    clearTimeout(waiting);
    waiting = undefined;
    publish();
  };
  return {
    now,
    soon: () => (throttle > 0 ? void (waiting ??= setTimeout(now, throttle)) : now()),
    flush: () => void (waiting !== undefined && now()),
  };
}

/** `changed` runs after every change the views see; `index` goes on with each list they see, told which replies it replaced. */
function signalState(changed: () => void, throttle: number, index: ChatIndex): ChatState<AgentMessage> {
  /** The messages as the SDK has them, always current. */
  let current: AgentMessage[] = [];
  const shown = signal<AgentMessage[]>([]);
  const status = signal<ChatStatus>("ready");
  const error = signal<Error>();
  const commit = (run: () => void) => (isolated(run), isolated(changed));
  /** The places of the replies replaced since the list last published; none: any (the list was set whole, or a reply went). */
  let replaced: Set<number> | undefined = new Set();
  /** The list the views saw last: the one the next list goes on from. */
  let published: AgentMessage[] = [];
  const messages = publisher(() => commit(() => {
    const places = replaced;
    replaced = new Set();
    if (places && current !== published) noteChange(current, { from: published, places });
    published = current;
    batch(() => {
      index.advance(current, places);
      shown.set(current);
    });
  }), throttle);
  // Not batched: views that tell a turn's end by seeing it busy and then not (a Changes panel reading again) must see each
  // status, and a quick turn's statuses come within one task.
  const settle = (run: () => void) => (messages.flush(), commit(run));
  return {
    // Tracked when a view reads it; current when read anywhere.
    get messages() {
      shown();
      return current;
    },
    set messages(list) {
      current = list;
      replaced = undefined;
      messages.now();
    },
    get status() {
      return status();
    },
    set status(next) {
      settle(() => batch(() => (index.working(busy(next)), status.set(next))));
    },
    get error() {
      return error();
    },
    set error(next) {
      settle(() => error.set(next));
    },
    pushMessage(message) {
      current = [...current, keep(message)];
      replaced?.add(current.length - 1);
      messages.now();
    },
    popMessage() {
      current = current.slice(0, -1);
      replaced = undefined;
      messages.now();
    },
    replaceMessage(at, message) {
      current = current.with(at, keep(message, current[at]));
      replaced?.add(at);
      messages.soon();
    },
    // Messages are JSON: a JSON round trip copies them faster than the `structuredClone` polyfill's generic walk.
    snapshot: (value) => JSON.parse(JSON.stringify(value)),
  };
}

export class Chat extends AbstractChat<AgentMessage> {
  /** Patches apply one at a time, in the order they came. */
  private patching: Promise<unknown> = Promise.resolve();
  /** What views read about the replies, kept as they change (runs, pending items, prompts). */
  readonly index: ChatIndex;

  constructor(id: string, transport: ChatTransport<AgentMessage>, changed: () => void = () => {}, throttle = streamThrottle) {
    const index = new ChatIndex();
    super({ id, transport, state: signalState(changed, throttle, index), messageMetadataSchema: metadataSchema, dataPartSchemas: dataSchemas });
    this.index = index;
  }

  restore(messages: AgentMessage[], error?: Error) {
    batch(() => {
      this.state.messages = messages;
      this.state.error = error;
      this.state.status = error ? "error" : "ready";
    });
  }

  /**
   * Applies `chunks` to the reply that holds `target`, a subagent run or an agent's question that outlived the turn that wrote
   * that reply (or whose last chunks that turn's reader never took): they go on it as if the stream had gone on. Resolves with
   * the reply as patched; none when no reply holds `target`.
   */
  patch(target: string, chunks: AgentChunk[]) {
    const patched = this.patching.then(async () => {
      provideStructuredClone();
      const found = holderOf(this.state.messages, target);
      if (!found) return undefined;
      const stream = new ReadableStream<AgentChunk>({ start: (controller) => (chunks.forEach((chunk) => controller.enqueue(chunk)), controller.close()) });
      let message: AgentMessage | undefined;
      for await (const next of readUIMessageStream<AgentMessage>({ message: this.state.snapshot(found), stream })) message = next;
      return message && this.replace(message);
    });
    this.patching = patched.catch(() => {});
    return patched;
  }

  /** Puts `message` in place of the reply with its id, if the chat has it; the reply as it is now. */
  replace(message: AgentMessage) {
    const index = this.state.messages.findLastIndex(({ id }) => id === message.id);
    if (index < 0) return undefined;
    this.state.replaceMessage(index, message);
    return this.state.messages[index];
  }
}

/** What views read of a chat. A chat that keeps no index (a stand-in) is read through its list (`runsOf`). */
export type ChatView = Pick<Chat, "messages" | "status" | "error"> & { index?: ChatIndex };
