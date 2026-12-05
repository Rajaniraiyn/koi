// A host over any text channel. A desktop serves its host to paired devices;
// a device mirrors it as a `Host` of its own: the same lists, the same actions
// (sent as calls), and each chat an AI SDK chat of its own, which resumes the
// host's: its messages, then its running turn's chunks, replayed and followed.
import { type ChatTransport, generateId, type UIMessageChunk, type WebSocketChatTransportResponse } from "ai";
import { signal } from "nsh";
import type { Actions, Host, LocalHost, SessionInfo } from "../host";
import { Chat } from "../host/chat-state";
import type { AgentMessage } from "../host/messages";

/** One connection: text in both directions. */
export type Channel = {
  send(text: string): void;
  onMessage(listener: (text: string) => void): void;
  onClose(listener: () => void): void;
  close(): void;
};

type Lists = { workspaces: string[]; sessions: SessionInfo[] };
type Hello = Lists & { name: string; home: string; token: string };
type Remote = Actions & {
  /** Pairs with a pairing code, or reconnects with the token an earlier hello gave. */
  hello(secret: string): Promise<Hello>;
  /**
   * The chat's messages; while a turn runs, its chunks follow as `stream` events under `requestId`, from the turn's
   * start. A turn that starts later is told (`turn`), to resume again.
   */
  resume(session: string, requestId: string): Promise<{ messages: AgentMessage[]; streaming: boolean }>;
};
type Call = { [K in keyof Remote]: { id: number; call: K; args: Parameters<Remote[K]> } }[keyof Remote];
type Reply = { id: number; result?: unknown; error?: string };
/** How devices pair with a desktop now: its address and one-use code. */
export type Pairing = { address: string; code: string; expires: number };
/** A desktop's pairing code as it changes, which it shows to its own browser too. */
export type PairingFeed = { current(): Pairing | undefined; observe(listener: () => void): () => void };

/** A resumed turn's chunks, numbered, then its end: the AI SDK's `WebSocketChatTransport` frames. */
type StreamFrame = Extract<WebSocketChatTransportResponse, { type: "chunk" | "end" }>;
type Event =
  | ({ event: "lists" } & Lists)
  | { event: "pairing"; pairing: Pairing | undefined }
  | { event: "turn"; session: string }
  | ({ event: "stream" } & StreamFrame);

const actionNames = ["folders", "addWorkspace", "removeWorkspace", "createSession", "createScratchSession", "removeSession", "send", "approve", "stop", "models", "setModel", "setAgent", "setPermissionMode", "workspaceDefaults", "defaults", "setDefaults", "health"] as const satisfies (keyof Actions)[];

/** Decides a hello: the device's lasting token, or none for a wrong secret. */
export type Admit = (secret: string) => string | undefined;

/** Serves `host` on `channel` once its hello is admitted; a connection given `pairing` (this machine's own) also gets the pairing code. */
export function serve(host: LocalHost, channel: Channel, admit: Admit, pairing?: PairingFeed) {
  // A send that fails (a closing socket) loses that message only: a mirror resumes a turn on the gap it leaves.
  const send = (message: Reply | Event) => {
    try {
      channel.send(JSON.stringify(message));
    } catch (error) {
      console.error("Could not send to a device:", error);
    }
  };
  const lists = (): Lists => ({ workspaces: host.workspaces(), sessions: host.sessions() });
  const stops = new Set<() => void>();
  /** The chats this connection resumed, each with the turn it follows, if one runs. */
  const following = new Map<string, ReadableStreamDefaultReader<UIMessageChunk> | undefined>();
  let paired = false;

  async function forward(reader: ReadableStreamDefaultReader<UIMessageChunk>, requestId: string) {
    let sequence = 0;
    for (let next; !(next = await reader.read()).done; ) send({ event: "stream", type: "chunk", requestId, sequence: sequence++, chunk: next.value });
    send({ event: "stream", type: "end", requestId });
  }

  const remote: Remote = {
    ...host,
    async hello(secret) {
      const token = admit(secret);
      if (!token) throw new Error("Wrong or expired pairing code");
      paired = true;
      stops.add(
        host.observe((event) => {
          if (event.type === "lists") send({ event: "lists", ...lists() });
          else if (following.has(event.session)) send({ event: "turn", session: event.session });
        }),
      );
      // This machine's own browser shows the desktop's pairing code, to pair phones from it.
      if (pairing) {
        const sendPairing = () => send({ event: "pairing", pairing: pairing.current() });
        stops.add(pairing.observe(sendPairing));
        sendPairing();
      }
      return { name: host.name, home: host.home, token, ...lists() };
    },
    async resume(session, requestId) {
      const { messages, stream } = host.resume(session);
      void following.get(session)?.cancel();
      const reader = stream?.getReader();
      following.set(session, reader);
      if (reader) void forward(reader, requestId);
      return { messages, streaming: Boolean(reader) };
    },
  };

  channel.onMessage(async (text) => {
    const { id, call, args } = JSON.parse(text) as Call;
    try {
      if (!paired && call !== "hello") throw new Error("Not paired");
      send({ id, result: await (remote[call] as (...args: unknown[]) => Promise<unknown>)(...args) });
    } catch (error) {
      send({ id, error: error instanceof Error ? error.message : String(error) });
      if (call === "hello") channel.close();
    }
  });
  channel.onClose(() => {
    stops.forEach((stop) => stop());
    following.forEach((reader) => void reader?.cancel());
  });
}

/** A host mirrored here: `connect`'s. */
export type Mirror = Host & {
  token: string;
  connected: () => boolean;
  pairing: () => Pairing | undefined;
  close(): void;
  /** Calls `listener` whenever its connection closes. */
  onClose(listener: () => void): void;
  /** Takes up `channel` after a disconnect, with the token: its lists are sent again, and every chat it shows resumes, in place. */
  reconnect(channel: Channel): Promise<void>;
};

/** A paired host on the other end of `channel`, mirrored here. */
export async function connect(channel: Channel, secret: string): Promise<Mirror> {
  const workspaces = signal<string[]>([]);
  const sessions = signal<SessionInfo[]>([]);
  const chats = new Map<string, Chat>();
  /** The turns being resumed, by request: their chat, stream and the number of the last chunk. */
  const requests = new Map<string, { session: string; stream: ReadableStreamDefaultController<UIMessageChunk>; sequence: number }>();
  const connected = signal(false);
  const pairing = signal<Pairing>();
  const closeListeners = new Set<() => void>();
  let current: { channel: Channel; call: <K extends keyof Remote>(name: K, ...args: Parameters<Remote[K]>) => Promise<Awaited<ReturnType<Remote[K]>>> };
  let next = 0;

  /** Takes up the host's chat: its messages, then its running turn (replayed from its start, then live). */
  const resume = (session: string) => void chats.get(session)?.resumeStream();

  const received = (frame: StreamFrame) => {
    const request = requests.get(frame.requestId);
    if (!request) return; // a turn no longer followed
    if (frame.type === "end") return (requests.delete(frame.requestId), request.stream.close());
    if (frame.sequence !== ++request.sequence) return (requests.delete(frame.requestId), resume(request.session)); // a chunk was lost: replay the turn
    request.stream.enqueue(frame.chunk);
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
      const { messages, streaming } = await current.call("resume", chatId, requestId);
      chat().messages = messages;
      if (streaming) return chunks;
      requests.delete(requestId);
      return null;
    },
  });

  /** Pairs over `channel` (with a code, or the token) and mirrors the host through it. */
  async function attach(channel: Channel, secret: string) {
    const pending = new Map<number, { resolve: (result: never) => void; reject: (error: Error) => void }>();
    const call = <K extends keyof Remote>(name: K, ...args: Parameters<Remote[K]>) =>
      new Promise<Awaited<ReturnType<Remote[K]>>>((resolve, reject) => {
        const id = next++;
        pending.set(id, { resolve, reject });
        channel.send(JSON.stringify({ id, call: name, args }));
      });
    channel.onMessage((text) => {
      const message = JSON.parse(text) as Reply | Event;
      if ("event" in message) {
        if (message.event === "lists") (workspaces.set(message.workspaces), sessions.set(message.sessions));
        else if (message.event === "pairing") pairing.set(message.pairing);
        else if (message.event === "turn") resume(message.session);
        else received(message);
        return;
      }
      const waiting = pending.get(message.id);
      pending.delete(message.id);
      if (message.error === undefined) waiting?.resolve(message.result as never);
      else waiting?.reject(new Error(message.error));
    });
    channel.onClose(() => {
      for (const { reject } of pending.values()) reject(new Error("Disconnected"));
      if (current?.channel !== channel) return;
      connected.set(false);
      closeListeners.forEach((listener) => listener());
    });
    const hello = await call("hello", secret);
    current = { channel, call };
    workspaces.set(hello.workspaces);
    sessions.set(hello.sessions);
    connected.set(true);
    return hello;
  }

  const hello = await attach(channel, secret);
  const actions = Object.fromEntries(actionNames.map((name) => [name, (...args: never[]) => (current.call as (name: keyof Remote, ...args: unknown[]) => Promise<unknown>)(name, ...args)])) as Actions;

  return {
    ...actions,
    name: hello.name,
    home: hello.home,
    token: hello.token,
    pairing,
    workspaces,
    sessions,
    connected,
    close: () => current.channel.close(),
    onClose: (listener) => void closeListeners.add(listener),
    async reconnect(channel) {
      await attach(channel, hello.token);
      for (const session of chats.keys()) resume(session);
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

/** Two channels joined to each other, for tests and for a host in the same app. */
export function loopback(): [Channel, Channel] {
  const make = () => ({ message: new Set<(text: string) => void>(), close: new Set<() => void>() });
  const [a, b] = [make(), make()];
  const end = (self: typeof a, other: typeof a): Channel => ({
    send: (text) => queueMicrotask(() => other.message.forEach((listener) => listener(text))),
    onMessage: (listener) => void self.message.add(listener),
    onClose: (listener) => void self.close.add(listener),
    close: () => queueMicrotask(() => [...a.close, ...b.close].forEach((listener) => listener())),
  });
  return [end(a, b), end(b, a)];
}
