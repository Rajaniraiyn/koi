// An AI SDK chat whose state is nsh signals, as the SDK's React, Vue and Svelte
// bindings each keep it in their own: reading `messages`, `status` or `error`
// is tracked like any signal.
import { AbstractChat, type ChatState, type ChatStatus, type ChatTransport } from "ai";
import { type AgentMessage, dataSchemas, metadataSchema } from "./messages";
import { signal } from "nsh";

/** Messages are JSON (nsh has no `structuredClone`). */
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** `changed`: called after each write, e.g. to list the chat's status. */
function signalState(changed: () => void): ChatState<AgentMessage> {
  const messages = signal<AgentMessage[]>([]);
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
  return {
    get messages() { return messages(); },
    set messages(list) { write(() => messages.set(list)); },
    get status() { return status(); },
    set status(next) { write(() => status.set(next)); },
    get error() { return error(); },
    set error(next) { write(() => error.set(next)); },
    // The AI SDK edits a streaming message in place, so the state keeps copies (as its React binding does).
    pushMessage: (message) => write(() => messages.update((list) => [...list, clone(message)])),
    popMessage: () => write(() => messages.update((list) => list.slice(0, -1))),
    replaceMessage: (index, message) => write(() => messages.update((list) => list.with(index, clone(message)))),
    snapshot: clone,
  };
}

export class Chat extends AbstractChat<AgentMessage> {
  constructor(id: string, transport: ChatTransport<AgentMessage>, changed: () => void = () => {}) {
    super({ id, transport, state: signalState(changed), messageMetadataSchema: metadataSchema, dataPartSchemas: dataSchemas });
  }
}

/** What a view reads of a chat. */
export type ChatView = Pick<Chat, "messages" | "status" | "error">;
