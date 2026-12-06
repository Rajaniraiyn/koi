// An AI SDK chat whose state is nsh signals, as the SDK's React, Vue and Svelte
// bindings each keep it in their own: reading `messages`, `status` or `error`
// is tracked like any signal.
import { AbstractChat, type ChatState, type ChatStatus, type ChatTransport } from "ai";
import { type AgentMessage, dataSchemas, metadataSchema } from "./messages";
import { signal } from "nsh";

/** Messages are JSON (nsh has no `structuredClone`). */
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** Whether two parts hold the same values, key by key (what the AI SDK changes in place is a part's own fields). */
const same = (a: object, b: object) => {
  let keys = 0;
  for (const key in b) {
    if (Reflect.get(a, key) !== Reflect.get(b, key)) return false;
    keys++;
  }
  for (const _ in a) keys--;
  return keys === 0;
};

/**
 * `message` as the state keeps it: a copy that shares, with `before` (the copy it replaces), every part that did not
 * change. The AI SDK edits a streaming message in place, but only its parts' own fields (a text's `text`, a call's
 * `state`, `input` and `output`), each set to a new value: a part copied field by field is a copy of it, and one whose
 * fields are all as before is the same. So a streamed word changes one part, and a view of any other part (a reply's
 * dozens of tool calls) sees no change at all; copying the whole message at each chunk made every part new, and every
 * row rebuilt itself, its buttons under the pointer too.
 */
export function keep(message: AgentMessage, before?: AgentMessage): AgentMessage {
  const prior = before?.id === message.id ? before.parts : [];
  return { ...message, parts: message.parts.map((part, index) => (prior[index] && same(prior[index], part) ? prior[index] : { ...part })) };
}

/**
 * How long a streaming reply's changes wait at most before its views see them: the AI SDK React binding's
 * `experimental_throttle`. An agent sends a few words, or a tool's input, dozens of times a second; each change of the
 * messages runs every view that reads them (and is a commit), so they see the reply at most this often, a few chunks
 * at a time. A new message, a status (the turn's end) or an error shows at once, with what waited before it.
 */
export const streamThrottle = 50;

/** `changed`: called after each write, e.g. to list the chat's status; `throttle`: as `streamThrottle` (0: none). */
function signalState(changed: () => void, throttle: number): ChatState<AgentMessage> {
  /** The messages as the AI SDK has them, always current: what it reads, edits and replaces. */
  let current: AgentMessage[] = [];
  /** Changes when the views are to see the messages again (`show`). */
  const shown = signal<AgentMessage[]>([]);
  const status = signal<ChatStatus>("ready");
  const error = signal<Error>();
  // Signals run their effects (views) inside `set`, and the AI SDK writes here mid-stream: what a view throws is
  // logged here, so it can never break the turn the SDK is streaming.
  const isolated = (run: () => void) => {
    try {
      run();
    } catch (error) {
      console.error("A chat view failed:", error);
    }
  };
  const write = (run: () => void) => (isolated(run), isolated(changed));
  let waiting: ReturnType<typeof setTimeout> | undefined;
  /** The views see the current messages, now. */
  const show = () => {
    clearTimeout(waiting);
    waiting = undefined;
    shown.set(current);
  };
  /** What waits for the throttle shows now: before a status or an error, so a turn never ends short of its last words. */
  const flush = () => waiting !== undefined && isolated(show);
  const messages = (next: AgentMessage[], soon = false) => {
    current = next;
    if (!soon || throttle <= 0) return write(show);
    waiting ??= setTimeout(() => write(show), throttle);
  };
  return {
    // Read by a view, it is tracked (and follows `show`); read anywhere, it is current.
    get messages() { shown(); return current; },
    set messages(list) { messages(list); },
    get status() { return status(); },
    set status(next) { flush(); write(() => status.set(next)); },
    get error() { return error(); },
    set error(next) { flush(); write(() => error.set(next)); },
    // The AI SDK edits a streaming message in place, so the state keeps copies (as its React binding does), sharing
    // what did not change (`keep`). The reply's own changes, chunk by chunk, wait for the throttle.
    pushMessage: (message) => messages([...current, keep(message)]),
    popMessage: () => messages(current.slice(0, -1)),
    replaceMessage: (index, message) => messages(current.with(index, keep(message, current[index])), true),
    // What the SDK goes on editing in place: a copy of its own.
    snapshot: clone,
  };
}

export class Chat extends AbstractChat<AgentMessage> {
  constructor(id: string, transport: ChatTransport<AgentMessage>, changed: () => void = () => {}, throttle = streamThrottle) {
    super({ id, transport, state: signalState(changed, throttle), messageMetadataSchema: metadataSchema, dataPartSchemas: dataSchemas });
  }
}

/** What a view reads of a chat. */
export type ChatView = Pick<Chat, "messages" | "status" | "error">;
