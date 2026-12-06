// A host over any text channel. A desktop serves its host to paired devices;
// a device mirrors it as a `Host` of its own: the same lists, the same actions
// (sent as calls), and each chat an AI SDK chat of its own, which resumes the
// host's: its messages, then its running turn's chunks, replayed and followed.
// A terminal the device shows is followed the same way: its kept output, then
// what it writes, as `terminal` events; reconnected, from where it left off.
import { type ChatTransport, generateId, type UIMessageChunk, type WebSocketChatTransportResponse } from "ai";
import { type Accessor, signal, untracked } from "nsh";
import type { Actions, Connection, Host, LocalHost, SessionInfo, TerminalEvent } from "../host";
import { Chat } from "../host/chat-state";
import { isWithin } from "../host/files";
import { Scrollback } from "../host/terminals";
import type { AgentMessage } from "../host/messages";

/** One connection: text in both directions. */
export type Channel = {
  send(text: string): void;
  onMessage(listener: (text: string) => void): void;
  onClose(listener: () => void): void;
  close(): void;
};

type Lists = { workspaces: string[]; sessions: SessionInfo[] };
/** `address`: where the device reaches the host on the network (`Host.address`), when it is on another machine. */
type Hello = Lists & { name: string; home: string; token: string; address?: string };
type Remote = Actions & {
  /** Pairs with a pairing code, or reconnects with the token an earlier hello gave. */
  hello(secret: string): Promise<Hello>;
  /**
   * The chat's messages; while a turn runs, its chunks follow as `stream` events under `requestId`, from the turn's
   * start. A turn that starts later is told (`turn`), to resume again.
   */
  resume(session: string, requestId: string): Promise<{ messages: AgentMessage[]; streaming: boolean }>;
  /** Sends the terminal's output after `from` (what the device has), then as it comes, as `terminal` events: how far it is now. */
  followTerminal(id: string, from: number): Promise<number>;
  unfollowTerminal(id: string): Promise<void>;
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
  | ({ event: "terminal"; id: string } & TerminalEvent)
  | ({ event: "stream" } & StreamFrame);

const actionNames = ["folders", "addWorkspace", "removeWorkspace", "createSession", "createScratchSession", "removeSession", "send", "queue", "editQueued", "moveQueued", "unqueue", "approve", "stop", "models", "setModel", "setAgent", "setPermissionMode", "workspaceDefaults", "defaults", "setDefaults", "health", "readFile", "changes", "openTerminal", "writeTerminal", "resizeTerminal", "closeTerminal", "findFiles", "listFiles", "slashCommands"] as const satisfies (keyof Actions)[];

/** Decides a hello: the device's lasting token, or none for a wrong secret. */
export type Admit = (secret: string) => string | undefined;

/**
 * What `serve` tells a connection beyond the host's lists: the pairing code (`pairing`, for a connection from this
 * machine), or the host's address on the network (`address`, for one from another machine, `Host.address`).
 */
export type ServeOptions = { pairing?: PairingFeed; address?: string };

/**
 * Serves `host` on `channel` once its hello is admitted. A device reads files (`readFile`) only in the host's home
 * folder and its workspaces (`isWithin`); this machine's own app reads any its capabilities grant.
 */
export function serve(host: LocalHost, channel: Channel, admit: Admit, { pairing, address }: ServeOptions = {}) {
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
  /** The terminals this connection follows, each with its unsubscribe. */
  const terminals = new Map<string, () => void>();
  let paired = false;
  /** What a device may read and list: the host's home folder and its workspaces. */
  const roots = () => [host.home, ...host.workspaces(), ...host.sessions().map((session) => session.workspace)];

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
      return { name: host.name, home: host.home, token, address, ...lists() };
    },
    async readFile(path) {
      if (!isWithin(path, roots())) throw new Error(`${path} is outside ${host.name}'s home folder and workspaces`);
      return host.readFile(path);
    },
    async listFiles(workspace, dir) {
      if (!isWithin(workspace, roots())) throw new Error(`${workspace} is outside ${host.name}'s home folder and workspaces`);
      return host.listFiles(workspace, dir);
    },
    async resume(session, requestId) {
      const { messages, stream } = host.resume(session);
      void following.get(session)?.cancel();
      const reader = stream?.getReader();
      following.set(session, reader);
      if (reader) void forward(reader, requestId);
      return { messages, streaming: Boolean(reader) };
    },
    async followTerminal(id, from) {
      terminals.get(id)?.();
      const { stop, end } = host.followTerminal(id, (event) => send({ event: "terminal", id, ...event }), from);
      terminals.set(id, stop);
      return end;
    },
    async unfollowTerminal(id) {
      terminals.get(id)?.();
      terminals.delete(id);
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
    terminals.forEach((stop) => stop());
  });
}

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
  const chats = new Map<string, Chat>();
  /** The turns being resumed, by request: their chat, stream and the number of the last chunk. */
  const requests = new Map<string, { session: string; stream: ReadableStreamDefaultController<UIMessageChunk>; sequence: number }>();
  /** The host's name, once its hello gives it. */
  let name = "The machine";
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
  /** The terminals shown here: their listeners, the output kept for the next, and how far into the host's it is. */
  const terminals = new Map<string, { listeners: Set<(event: TerminalEvent) => void>; output: Scrollback; received: number }>();
  const pairing = signal<Pairing>();
  const closeListeners = new Set<() => void>();
  let current: { channel: Channel; call: <K extends keyof Remote>(name: K, ...args: Parameters<Remote[K]>) => Promise<Awaited<ReturnType<Remote[K]>>> };
  let next = 0;

  /** Takes up the host's chat: its messages, then its running turn (replayed from its start, then live). Disconnected, the reconnect does. */
  const resume = (session: string) => void untracked(() => connection() === "connected" && chats.get(session)?.resumeStream());

  /** Follows the host's terminal from what it has: disconnected, the reconnect does. */
  const followTerminal = (id: string) => {
    const shown = terminals.get(id);
    if (!shown || untracked(connection) !== "connected") return;
    current.call("followTerminal", id, shown.received).then(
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
        else if (message.event === "terminal") terminalEvent(message.id, "data" in message ? { data: message.data } : { exit: message.exit });
        else received(message);
        return;
      }
      const waiting = pending.get(message.id);
      pending.delete(message.id);
      if (message.error === undefined) waiting?.resolve(message.result as never);
      else waiting?.reject(new Error(message.error));
    });
    channel.onClose(() => {
      // A call already sent may have reached the host or not: it fails, rather than run twice.
      for (const { reject } of pending.values()) reject(new Error(`Lost the connection to ${name}`));
      if (current?.channel !== channel || closed) return;
      if (connection() === "connected") settle("reconnecting");
      closeListeners.forEach((listener) => listener());
    });
    const hello = await call("hello", secret);
    current = { channel, call };
    workspaces.set(hello.workspaces);
    sessions.set(hello.sessions);
    name = hello.name;
    settle("connected");
    return hello;
  }

  let closed = false;
  const hello = await attach(channel, secret);
  const request = async (action: keyof Actions, args: unknown[]) => {
    // An optional argument left out stays out: JSON would send it as `null`, which no default takes.
    while (args.length && args.at(-1) === undefined) args = args.slice(0, -1);
    await ready();
    return (current.call as (name: keyof Remote, ...args: unknown[]) => Promise<unknown>)(action, ...args);
  };
  const actions = Object.fromEntries(actionNames.map((action) => [action, (...args: unknown[]) => request(action, args)])) as Actions;

  return {
    ...actions,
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
        if (untracked(connection) === "connected") current.call("unfollowTerminal", id).catch(() => {});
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
