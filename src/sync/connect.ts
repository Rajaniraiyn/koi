import { type ChatTransport, generateId, type UIMessageChunk } from "ai";
import { type Accessor, signal, untracked } from "nsh";
import type { Actions, Connection, Host, SessionInfo, TerminalEvent } from "../host";
import { Chat } from "../host/chat-state";
import type { AgentMessage } from "../host/messages";
import { Scrollback } from "../host/terminals";
import type { Pairing } from "../host/pairing";
import { actionNames, remoteNames, type Event, type Remote, type StreamFrame } from "./protocol";
import { type Channel, caller, methods } from "./rpc";

export class OfflineError extends Error {
  constructor(name: string) {
    super(`${name} is offline`);
    this.name = "OfflineError";
  }
}

/** `reconnecting` until first settled; `name()` names the machine in an `OfflineError`. */
export function connectionState(name: () => string) {
  const connection = signal<Connection>("reconnecting");
  const waiting = new Set<{ resolve: () => void; reject: (error: Error) => void }>();
  return {
    connection,
    settle(next: Connection) {
      connection.set(next);
      if (next === "reconnecting") return;
      for (const each of waiting) {
        if (next === "connected") each.resolve();
        else each.reject(new OfflineError(name()));
      }
      waiting.clear();
    },
    ready(): Promise<void> {
      const now = untracked(connection);
      if (now === "connected") return Promise.resolve();
      if (now === "offline") return Promise.reject(new OfflineError(name()));
      return new Promise<void>((resolve, reject) => void waiting.add({ resolve, reject }));
    },
  };
}

export type Mirror = Host & {
  token: string;
  connected: () => boolean;
  connection: Accessor<Connection>;
  pairing: () => Pairing | undefined;
  /** Closes it for good: it is offline, and what waits for it fails. */
  close(): void;
  /** Calls `listener` whenever its connection closes. */
  onClose(listener: () => void): void;
  /** Takes up `channel` after a disconnect; `secret` defaults to the first hello's token (a far Koi's rendezvous secret differs each launch). Chats resume in place and waiting calls go. */
  reconnect(channel: Channel, secret?: string): Promise<void>;
  /** Whether the owner still retries (calls wait) or gave up (calls fail at once); no effect while connected. */
  setRetrying(retrying: boolean): void;
};

/** Mirrors the paired host on `channel`. After a close, calls wait for `reconnect` until `setRetrying(false)` makes it offline; `retry` backs its Reconnect action. */
export async function connect(channel: Channel, secret: string, options: { retry?: () => void } = {}): Promise<Mirror> {
  const sameItems = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, index) => item === b[index]);
  const workspaces = signal<string[]>([], { equals: sameItems });
  const sessions = signal<SessionInfo[]>([], { equals: sameItems });
  // A list arrives whole, as fresh objects: a session unchanged keeps its object, so only rows that changed rerun.
  const setSessions = (now: SessionInfo[]) => {
    const was = untracked(sessions);
    sessions.set(now.map((next) => was.find((each) => each.id === next.id && JSON.stringify(each) === JSON.stringify(next)) ?? next));
  };
  const pairing = signal<Pairing>();
  const chats = new Map<string, Chat>();
  const requests = new Map<string, { session: string; stream: ReadableStreamDefaultController<UIMessageChunk>; sequence: number }>();
  const terminals = new Map<string, { listeners: Set<(event: TerminalEvent) => void>; output: Scrollback; received: number }>();
  const closeListeners = new Set<() => void>();
  let name = "The machine";
  let closed = false;
  let current: { channel: Channel } & ReturnType<typeof caller<Remote, Event>>;

  const { connection, settle, ready } = connectionState(() => name);

  // While disconnected, `reconnect` resumes instead.
  const resume = (session: string) => void untracked(() => connection() === "connected" && chats.get(session)?.resumeStream());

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
    } else if ("folder" in event) {
      shown.output.folder = event.folder;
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
        return void (workspaces.set(event.workspaces), setSessions(event.sessions));
      case "pairing":
        return pairing.set(event.pairing);
      case "turn":
        return resume(event.session);
      case "terminal":
        return terminalEvent(event.id, "data" in event ? { data: event.data } : "folder" in event ? { folder: event.folder } : { exit: event.exit });
      case "stream":
        return received(event);
    }
  };

  const transport = (chat: () => Chat): ChatTransport<AgentMessage> => ({
    resumeStreamIsReplay: true,
    sendMessages: () => Promise.reject(new Error("A mirror's turns start on its host: use `send`")),
    async reconnectToStream({ chatId }) {
      const requestId = generateId();
      let stream!: ReadableStreamDefaultController<UIMessageChunk>;
      const chunks = new ReadableStream<UIMessageChunk>({ start: (opened) => void (stream = opened), cancel: () => void requests.delete(requestId) });
      requests.set(requestId, { session: chatId, stream, sequence: -1 });
      const { messages, streaming, error } = await current.remote.resume(chatId, requestId);
      chat().messages = messages;
      if (streaming) return chunks;
      requests.delete(requestId);
      // The SDK fails a resume that throws, as the host's chat failed: the mirror shows its error and Retry.
      if (error !== undefined) throw new Error(error);
      return null;
    },
  });

  // With `id`, refuses a host that is not the same Koi.
  async function attach(channel: Channel, secret: string, id?: string) {
    const rpc = caller<Remote, Event>(channel, remoteNames, heard, () => `Lost the connection to ${name}`);
    channel.onClose(() => {
      if (current?.channel !== channel || closed) return;
      if (connection() === "connected") settle("reconnecting");
      closeListeners.forEach((listener) => listener());
    });
    const hello = await rpc.remote.hello(secret);
    if (id !== undefined && hello.id !== id) {
      channel.close();
      throw new Error(`${hello.name} answered in place of ${name}`);
    }
    current = { channel, ...rpc };
    workspaces.set(hello.workspaces);
    setSessions(hello.sessions);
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
    id: hello.id,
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
    async reconnect(channel, secret = hello.token) {
      await attach(channel, secret, hello.id);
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
        if (shown.output.folder) listener({ folder: shown.output.folder });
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
