// An AI SDK chat whose state is nsh signals, as the SDK's React, Vue and Svelte
// bindings each keep it in their own: reading `messages`, `status` or `error`
// is tracked like any signal.
//
// A reply streams dozens of chunks a second into this state, and every view of
// the conversation reads it, so its cost is designed here, in four properties:
// - Parts are shared structurally (`keep`): the SDK edits its streaming message
//   in place, and the state keeps a copy in which every part that did not
//   change is the very object it was, so a view of an unchanged part (a reply's
//   dozens of tool rows, their buttons under the pointer) never updates.
// - The messages are published once per `streamThrottle` at most while a reply
//   streams (`publisher`): the views see a few chunks at a time.
// - What waits is published before anything that ends or starts a stretch of
//   streaming (a status, an error, a new message), so a turn never ends short
//   of its last words.
// - A view that throws while it updates is logged here (`isolated`): the SDK
//   writes this state mid-stream, and no view can break the turn it streams.
import { AbstractChat, type ChatState, type ChatStatus, type ChatTransport } from "ai";
import { signal } from "nsh";
import { type AgentMessage, dataSchemas, metadataSchema } from "./messages";

/**
 * How long a streaming reply's changes wait at most before its views see them: the AI SDK React binding's
 * `experimental_throttle`.
 */
export const streamThrottle = 50;

/** Whether two parts hold the same values, key by key (what the AI SDK changes in place is a part's own fields). */
function same(a: object, b: object) {
  let keys = 0;
  for (const key in b) {
    if (Reflect.get(a, key) !== Reflect.get(b, key)) return false;
    keys++;
  }
  for (const _ in a) keys--;
  return keys === 0;
}

/**
 * `message` as the state keeps it: a copy that shares, with `before` (the copy it replaces), every part that did not
 * change. The SDK sets a changed part's fields (a text's `text`, a call's `state`, `input` and `output`) to new values,
 * so a part copied field by field is a copy of it, and one whose fields are all as before is the same.
 */
export function keep(message: AgentMessage, before?: AgentMessage): AgentMessage {
  const prior = before?.id === message.id ? before.parts : [];
  return { ...message, parts: message.parts.map((part, index) => (prior[index] && same(prior[index], part) ? prior[index] : { ...part })) };
}

/** Runs `run`, logging what a view it updates throws. */
function isolated(run: () => void) {
  try {
    run();
  } catch (error) {
    console.error("A chat view failed:", error);
  }
}

/** Runs `publish` now, or `soon`: at most once every `throttle` ms (0: at once); `flush` runs what waits now. */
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

/** The chat's state: `changed` runs after every change the views see (e.g. to list the chat's status). */
function signalState(changed: () => void, throttle: number): ChatState<AgentMessage> {
  /** The messages as the SDK has them, always current: what it reads, edits and replaces. */
  let current: AgentMessage[] = [];
  /** Changes when the views are to see the messages again. */
  const shown = signal<AgentMessage[]>([]);
  const status = signal<ChatStatus>("ready");
  const error = signal<Error>();
  const commit = (run: () => void) => (isolated(run), isolated(changed));
  const messages = publisher(() => commit(() => shown.set(current)), throttle);
  /** A change that ends or starts a stretch of streaming: what waits shows first. */
  const settle = (run: () => void) => (messages.flush(), commit(run));
  return {
    // Read by a view, it is tracked (and follows what is shown); read anywhere, it is current.
    get messages() {
      shown();
      return current;
    },
    set messages(list) {
      current = list;
      messages.now();
    },
    get status() {
      return status();
    },
    set status(next) {
      settle(() => status.set(next));
    },
    get error() {
      return error();
    },
    set error(next) {
      settle(() => error.set(next));
    },
    pushMessage(message) {
      current = [...current, keep(message)];
      messages.now();
    },
    popMessage() {
      current = current.slice(0, -1);
      messages.now();
    },
    // The streaming reply's changes, chunk by chunk.
    replaceMessage(index, message) {
      current = current.with(index, keep(message, current[index]));
      messages.soon();
    },
    // What the SDK goes on editing in place: a copy of its own (messages are JSON; nsh has no `structuredClone`).
    snapshot: (value) => JSON.parse(JSON.stringify(value)),
  };
}

export class Chat extends AbstractChat<AgentMessage> {
  /** `changed`: called after each change the views see; `throttle`: as `streamThrottle` (0: none). */
  constructor(id: string, transport: ChatTransport<AgentMessage>, changed: () => void = () => {}, throttle = streamThrottle) {
    super({ id, transport, state: signalState(changed, throttle), messageMetadataSchema: metadataSchema, dataPartSchemas: dataSchemas });
  }
}

/** What a view reads of a chat. */
export type ChatView = Pick<Chat, "messages" | "status" | "error">;
