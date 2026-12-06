import { type ChatTransport, generateId, type UIMessageChunk } from "ai";
import { type Accessor, signal, untracked } from "nsh";
import type { Actions, Connection, Host, SessionInfo, TerminalEvent } from "../host";
import { Chat } from "../host/chat-state";
import type { AgentMessage } from "../host/messages";
import { Scrollback } from "../host/terminals";
import { actionNames, remoteNames, type Event, type Pairing, type Remote, type StreamFrame } from "./protocol";
import { type Channel, caller, methods } from "./rpc";

/** A host mirrored here: `connect`'s. */
export type Mirror = Host & {
  token: string;
  connected: () => boolean;
  connection: Accessor<Connection>;
  pairing: () => Pairing | undefined;
  /** Closes it for good: it is offline, and what waits for it fails. */
  close(): void;
  /** Calls `listener` whenever its connection closes. */
  onClose(listener: () => void): void;
  /** Takes up `channel` after a disconnect, with the token: its lists are sent again, every chat it shows resumes, in place, and the calls that waited go. */
  reconnect(channel: Channel): Promise<void>;
  /** Whoever reconnects it says whether it still tries (calls wait) or gave up (calls fail at once); while connected it changes nothing. */
  setRetrying(retrying: boolean): void;
};

/** Thrown by a call to a mirror that is offline: its owner gave up reconnecting. */
export class OfflineError extends Error {
  constructor(name: string) {
    super(`${name} is offline`);
    this.name = "OfflineError";
  }
}

/**
 * A paired host on the other end of `channel`, mirrored here. Once the channel closes it is `reconnecting` and calls
 * wait for the next `reconnect`, until its owner gives up (`setRetrying(false)`: `offline`), when they fail; `retry`
 * is what its Reconnect does (its owner's).
 */
export async function connect(channel: Channel, secret: string, options: { retry?: () => void } = {}): Promise<Mirror> {
  const workspaces = signal<string[]>([]);
  const sessions = signal<SessionInfo[]>([]);
  const pairing = signal<Pairing>();
  const chats = new Map<string, Chat>();
  /** The turns being resumed, by request: their chat, stream and the number of the last chunk. */
  const requests = new Map<string, { session: string; stream: ReadableStreamDefaultController<UIMessageChunk>; sequence: number }>();
  /** The terminals shown here: their listeners, the output kept for the next, and how far into the host's it is. */
  const terminals = new Map<string, { listeners: Set<(event: TerminalEvent) => void>; output: Scrollback; received: number }>();
  const closeListeners = new Set<() => void>();
  /** The host's name, once its hello gives it. */
  let name = "The machine";
  let closed = false;
  /** The connection in use: the latest `attach`'s. */
  let current: { channel: Channel } & ReturnType<typeof caller<Remote, Event>>;

  const connection = signal<Connection>("reconnecting");
  /** The calls made while it reconnects: they go once it is back, and fail if it goes offline. */
  const waiting = new Set<{ resolve: () => void; reject: (error: Error) => void }>();
  const settle = (next: Connection) => {
    connection.set(next);
    if (next === "reconnecting") return;
    for (const each of waiting) {
      if (next === "connected") each.resolve();
      else each.reject(new OfflineError(name));
    }
    waiting.clear();
  };
  /** Resolves once a call can go: at once while connected, after the reconnect while reconnecting; fails while offline. */
  const ready = () => {
    const now = untracked(connection);
    if (now === "connected") return Promise.resolve();
    if (now === "offline") return Promise.reject(new OfflineError(name));
    return new Promise<void>((resolve, reject) => void waiting.add({ resolve, reject }));
  };

  /** Takes up the host's chat: its messages, then its running turn (replayed from its start, then live). Disconnected, the reconnect does. */
  const resume = (session: string) => void untracked(() => connection() === "connected" && chats.get(session)?.resumeStream());

  /** Follows the host's terminal from what it has: disconnected, the reconnect does. */
  const followTerminal = (id: string) => {
    const shown = terminals.get(id);
    if (!shown || untracked(connection) !== "connected") return;
    current.remote.followTerminal(id, shown.received).then(
      (end) => void (shown.received = end),
      () => {},
    );
  };
  const terminalEvent = (id: string, event: TerminalEvent) => {
    const shown = terminals.get(id);
    if (!shown) return;
    if ("data" in event) {
      shown.received += event.data.length;
      shown.output.add(event.data);
    } else {
      shown.output.ended = true;
      shown.output.exit = event.exit;
    }
    shown.listeners.forEach((listener) => listener(event));
  };

  const received = (frame: StreamFrame) => {
    const request = requests.get(frame.requestId);
    if (!request) return; // a turn no longer followed
    if (frame.type === "end") return (requests.delete(frame.requestId), request.stream.close());
    if (frame.sequence !== ++request.sequence) return (requests.delete(frame.requestId), resume(request.session)); // a chunk was lost: replay the turn
    request.stream.enqueue(frame.chunk);
  };

  const heard = (event: Event) => {
    switch (event.event) {
      case "lists":
        return void (workspaces.set(event.workspaces), sessions.set(event.sessions));
      case "pairing":
        return pairing.set(event.pairing);
      case "turn":
        return resume(event.session);
      case "terminal":
        return terminalEvent(event.id, "data" in event ? { data: event.data } : { exit: event.exit });
      case "stream":
        return received(event);
    }
  };

  /** Each chat's transport: its turns start on the host (`send`), and it resumes the host's. */
  const transport = (chat: () => Chat): ChatTransport<AgentMessage> => ({
    resumeStreamIsReplay: true,
    sendMessages: () => Promise.reject(new Error("A mirror's turns start on its host: use `send`")),
    async reconnectToStream({ chatId }) {
      const requestId = generateId();
      let stream!: ReadableStreamDefaultController<UIMessageChunk>;
      const chunks = new ReadableStream<UIMessageChunk>({ start: (opened) => void (stream = opened), cancel: () => void requests.delete(requestId) });
      requests.set(requestId, { session: chatId, stream, sequence: -1 });
      const { messages, streaming } = await current.remote.resume(chatId, requestId);
      chat().messages = messages;
      if (streaming) return chunks;
      requests.delete(requestId);
      return null;
    },
  });

  /** Pairs over `channel` (with a code, or the token) and mirrors the host through it. */
  async function attach(channel: Channel, secret: string) {
    const rpc = caller<Remote, Event>(channel, remoteNames, heard, () => `Lost the connection to ${name}`);
    channel.onClose(() => {
      if (current?.channel !== channel || closed) return;
      if (connection() === "connected") settle("reconnecting");
      closeListeners.forEach((listener) => listener());
    });
    const hello = await rpc.remote.hello(secret);
    current = { channel, ...rpc };
    workspaces.set(hello.workspaces);
    sessions.set(hello.sessions);
    name = hello.name;
    settle("connected");
    return hello;
  }

  const hello = await attach(channel, secret);
  const request = async (action: string, args: unknown[]) => {
    await ready();
    return current.call(action, args);
  };

  return {
    ...methods<Actions>(actionNames, request),
    name: hello.name,
    home: hello.home,
    address: hello.address,
    token: hello.token,
    pairing,
    workspaces,
    sessions,
    connected: () => connection() === "connected",
    connection,
    retry: options.retry,
    close() {
      closed = true;
      settle("offline");
      current.channel.close();
    },
    onClose: (listener) => void closeListeners.add(listener),
    async reconnect(channel) {
      await attach(channel, hello.token);
      closed = false;
      for (const session of chats.keys()) resume(session);
      for (const id of terminals.keys()) followTerminal(id);
    },
    setRetrying(retrying) {
      if (connection() !== "connected" && !closed) settle(retrying ? "reconnecting" : "offline");
    },
    terminalOutput(id, listener) {
      let shown = terminals.get(id);
      if (!shown) {
        shown = { listeners: new Set(), output: new Scrollback(), received: 0 };
        terminals.set(id, shown);
        followTerminal(id);
      } else {
        const kept = shown.output.since();
        if (kept) listener({ data: kept });
        if (shown.output.ended) listener({ exit: shown.output.exit ?? null });
      }
      shown.listeners.add(listener);
      const following = shown;
      return () => {
        following.listeners.delete(listener);
        if (following.listeners.size || terminals.get(id) !== following) return;
        terminals.delete(id);
        if (untracked(connection) === "connected") current.remote.unfollowTerminal(id).catch(() => {});
      };
    },
    chat(session) {
      let chat = chats.get(session);
      if (!chat) {
        const created: Chat = new Chat(session, transport(() => created));
        chats.set(session, (chat = created));
        resume(session);
      }
      return chat;
    },
  };
}
