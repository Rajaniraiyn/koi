import { type ChatTransport, generateId } from "ai";
import { type Accessor, batch, signal, type Signal, untracked } from "nsh";
import type { Actions, Connection, Host, SessionInfo, TerminalEvent, UsageFilter } from "../host";
import { Chat } from "../host/chat-state";
import type { AgentChunk, AgentMessage } from "../host/messages";
import { Scrollback } from "../host/terminals";
import type { Pairing } from "../host/pairing";
import { actionNames, anotherKoi, remoteNames, type Event, type Lists, type Remote, type StreamFrame } from "./protocol";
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
  const waiting = new Set<(next: Connection) => void>();
  return {
    connection,
    settle(next: Connection) {
      connection.set(next);
      if (next === "reconnecting") return;
      for (const finish of waiting) finish(next);
      waiting.clear();
    },
    ready(signal?: AbortSignal): Promise<void> {
      if (signal?.aborted) return Promise.reject(signal.reason);
      const now = untracked(connection);
      if (now === "connected") return Promise.resolve();
      if (now === "offline") return Promise.reject(new OfflineError(name()));
      return new Promise<void>((resolve, reject) => {
        const abort = () => {
          waiting.delete(finish);
          reject(signal?.reason);
        };
        const finish = (next: Connection) => {
          signal?.removeEventListener("abort", abort);
          if (next === "connected") resolve();
          else reject(new OfflineError(name()));
        };
        waiting.add(finish);
        signal?.addEventListener("abort", abort, { once: true });
      });
    },
  };
}

export type Mirror = Host & {
  token: string;
  connected: () => boolean;
  connection: Accessor<Connection>;
  pairing: () => Pairing | undefined;
  retainChat(session: string): () => void;
  /** Closes it for good: it is offline, and what waits for it fails. */
  close(): void;
  /** Calls `listener` whenever its connection closes. */
  onClose(listener: () => void): void;
  /** Takes up `channel` after a disconnect; `secret` defaults to the first hello's token (a far Koi's rendezvous secret differs each launch). Chats resume in place and waiting calls go. */
  reconnect(channel: Channel, secret?: string): Promise<void>;
  /** Whether the owner still retries (calls wait) or gave up (calls fail at once); no effect while connected. */
  setRetrying(retrying: boolean): void;
};

/**
 * A chat this device follows. Leases (`retainChat`) keep it while held; a read without one (`chat`) keeps it until it has
 * gone unread for the connection's `idleChat`, so a momentary read (a press, a follower's poll) does not follow the
 * session for the connection's life. Letting it go flips `gone`, which every reader tracked: a view still showing it
 * reads again and follows a fresh one.
 */
type MirroredChat = { chat: Chat; before: Signal<number | undefined>; viewers: number; gone: Signal<boolean>; lastRead: number; idle?: ReturnType<typeof setTimeout> };
type IncomingStream = { channel: Channel; session: string; stream: ReadableStreamDefaultController<AgentChunk>; sequence: number; end(): void };

/**
 * Mirrors the paired host on `channel`. After a close, calls wait for `reconnect` until `setRetrying(false)` makes it
 * offline; `retry` backs its Reconnect action. `install`: the Koi it must be (a kept machine's id), else any; reconnects
 * hold to the first hello's.
 */
export async function connect(channel: Channel, secret: string, options: { retry?: () => void; idleChat?: number; install?: string } = {}): Promise<Mirror> {
  const idleChat = options.idleChat ?? 60_000;
  const sameItems = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, index) => item === b[index]);
  const workspaces = signal<string[]>([], { equals: sameItems });
  const sessions = signal<SessionInfo[]>([], { equals: sameItems });
  const archived = signal<SessionInfo[]>([], { equals: sameItems });
  // A list arrives whole, as fresh objects: a session unchanged keeps its object, so only rows that changed rerun.
  // Archived sessions come in it, told apart by `archived`.
  const setSessions = (now: SessionInfo[]) => {
    const was = new Map([...untracked(sessions), ...untracked(archived)].map((session) => [session.id, session]));
    const kept = now.map((next) => {
      const previous = was.get(next.id);
      return previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
    });
    batch(() => {
      sessions.set(kept.filter((session) => session.archived === undefined));
      archived.set(kept.filter((session) => session.archived !== undefined).sort((a, b) => (b.archived ?? 0) - (a.archived ?? 0)));
    });
  };
  const pairing = signal<Pairing>();
  const chats = new Map<string, MirroredChat>();
  const requests = new Map<string, IncomingStream>();
  const terminals = new Map<string, { listeners: Set<(event: TerminalEvent) => void>; output: Scrollback; received: number }>();
  const closeListeners = new Set<() => void>();
  let name = "The machine";
  let closed = false;
  let closeCount = 0;
  let historyPages = false;
  let chatLeases = false;
  let promptIndex = false;
  let usageReport = false;
  let usageOverview = false;
  let scopedHarnessOptions: true | undefined;
  let current: { channel: Channel } & ReturnType<typeof caller<Remote, Event>>;

  const { connection, settle, ready } = connectionState(() => name);

  // While disconnected, `reconnect` resumes instead.
  const resume = (session: string) => void untracked(() => connection() === "connected" && chats.get(session)?.chat.resumeStream());

  const followTerminal = (id: string) => {
    const shown = terminals.get(id);
    if (!shown || untracked(connection) !== "connected") return;
    const link = current;
    link.remote.followTerminal(id, shown.received).then(
      (end) => {
        // The reply can follow newer output or outlive this link or subscription.
        if (current === link && terminals.get(id) === shown) shown.received = Math.max(shown.received, end);
      },
      () => {},
    );
  };
  const terminalEvent = (id: string, event: TerminalEvent) => {
    const shown = terminals.get(id);
    if (!shown) return;
    if ("data" in event) {
      const end = event.end;
      if (end === undefined) shown.received += event.data.length;
      else {
        const unseen = end - shown.received;
        if (unseen <= 0) return;
        if (unseen < event.data.length) event = { ...event, data: event.data.slice(-unseen) };
        shown.received = end;
      }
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
    if (frame.type === "end") return request.end();
    if (frame.sequence !== ++request.sequence) return (resume(request.session), request.end()); // a chunk was lost: replay the turn
    request.stream.enqueue(frame.chunk);
  };
  const endStreams = (channel: Channel) => {
    for (const request of requests.values()) if (request.channel === channel) request.end();
  };

  const heard = (event: Event) => {
    switch (event.event) {
      case "lists":
        return void (workspaces.set(event.workspaces), setSessions(event.sessions));
      case "pairing":
        return pairing.set(event.pairing);
      case "turn":
        return resume(event.session);
      // Events and replies share one ordered link, and the host tells a patched reply only once it has it itself, the
      // latest of a burst: an event never holds an older state than a resume's snapshot sent before it, so replacing wins.
      case "message":
        return void untracked(() => chats.get(event.session)?.chat.replace(event.message));
      case "terminal":
        return terminalEvent(event.id, "data" in event ? { data: event.data, end: event.end } : "folder" in event ? { folder: event.folder } : { exit: event.exit });
      case "stream":
        return received(event);
    }
  };

  const transport = (chat: () => Chat): ChatTransport<AgentMessage> => ({
    resumeStreamIsReplay: true,
    sendMessages: () => Promise.reject(new Error("A mirror's turns start on its host: use `send`")),
    async reconnectToStream({ chatId, abortSignal }) {
      const link = current;
      const requestId = generateId();
      let stream!: ReadableStreamDefaultController<AgentChunk>;
      const deleteRequest = () => {
        abortSignal?.removeEventListener("abort", end);
        return requests.delete(requestId);
      };
      const end = () => {
        if (deleteRequest()) stream.close();
      };
      const chunks = new ReadableStream<AgentChunk>({ start: (opened) => void (stream = opened), cancel: () => void deleteRequest() });
      requests.set(requestId, { channel: link.channel, session: chatId, stream, sequence: -1, end });
      abortSignal?.addEventListener("abort", end, { once: true });
      try {
        const { messages, streaming, error, before } = await link.call("resume", [chatId, requestId], abortSignal);
        const entry = chats.get(chatId);
        if (abortSignal?.aborted || current !== link || untracked(connection) !== "connected" || entry?.chat !== chat()) {
          end();
          return null;
        }
        batch(() => {
          chat().messages = messages;
          entry.before.set(before);
        });
        if (streaming) return chunks;
        end();
        // A failed turn throws so the mirror shows the host's error and Retry.
        if (error !== undefined) throw new Error(error);
        return null;
      } catch (error) {
        end();
        throw error;
      }
    },
  });

  // With `install`, fails with `anotherKoi` when a different Koi answers, whether it tells (it was asked for `install`) or not.
  async function attach(channel: Channel, secret: string, install?: string) {
    const openedAt = closeCount;
    let ended = false;
    let pending: { lists?: Lists; pairing?: Extract<Event, { event: "pairing" }> } | undefined = {};
    const lost = () => `Lost the connection to ${name}`;
    const rpc = caller<Remote, Event>(channel, remoteNames, (event) => {
      if (ended) return;
      if (current?.channel === channel && !closed) heard(event);
      // A full list or pairing update may reach us before the hello reply.
      else if (pending && event.event === "lists") pending.lists = event;
      else if (pending && event.event === "pairing") pending.pairing = event;
    }, lost);
    channel.onClose(() => {
      ended = true;
      endStreams(channel);
      if (current?.channel !== channel || closed) return;
      if (connection() === "connected") settle("reconnecting");
      closeListeners.forEach((listener) => listener());
    });
    const hello = await rpc.remote.hello(secret, install);
    if (ended || openedAt !== closeCount) {
      channel.close();
      throw new Error(lost());
    }
    if (install !== undefined && hello.id !== install) {
      channel.close();
      throw new Error(anotherKoi);
    }
    const previous = current?.channel;
    current = { channel, ...rpc };
    if (previous && previous !== channel) {
      endStreams(previous);
      previous.close();
    }
    closed = false;
    historyPages = !!hello.historyPages;
    chatLeases = !!hello.chatLeases;
    promptIndex = !!hello.promptIndex;
    usageReport = !!hello.usageReport;
    usageOverview = !!hello.usageOverview;
    scopedHarnessOptions = hello.scopedHarnessOptions;
    name = hello.name;
    const lists = pending?.lists ?? hello;
    const pairingUpdate = pending?.pairing;
    pending = undefined;
    batch(() => {
      workspaces.set(lists.workspaces);
      setSessions(lists.sessions);
      if (pairingUpdate) heard(pairingUpdate);
      settle("connected");
    });
    return hello;
  }

  const hello = await attach(channel, secret, options.install);
  function openChat(session: string): MirroredChat {
    const existing = chats.get(session);
    if (existing) return existing;
    const chat: Chat = new Chat(session, transport(() => chat));
    const entry: MirroredChat = { chat, before: signal<number>(), viewers: 0, gone: signal(false), lastRead: 0 };
    chats.set(session, entry);
    resume(session);
    return entry;
  }

  /** Stops following `entry` once nothing holds it: no lease, no read within `idleChat`, no turn streaming into it. */
  function letGo(session: string, entry: MirroredChat) {
    if (entry.viewers || entry.idle !== undefined || chats.get(session) !== entry) return;
    chats.delete(session);
    if (chatLeases && untracked(connection) === "connected") void current.remote.unfollowChat(session).catch(() => {});
    void entry.chat.dispose();
    entry.gone.set(true);
  }

  /** A read without a lease: it keeps the chat for `idleChat` after the last one. */
  function read(session: string, entry: MirroredChat) {
    entry.lastRead = Date.now();
    if (entry.viewers || entry.idle !== undefined) return;
    const check = () => {
      const left = entry.lastRead + idleChat - Date.now();
      const streaming = entry.chat.status === "submitted" || entry.chat.status === "streaming";
      if (left > 0 || streaming) return void (entry.idle = setTimeout(check, left > 0 ? left : idleChat));
      entry.idle = undefined;
      letGo(session, entry);
    };
    entry.idle = setTimeout(check, idleChat);
  }

  const request = async (action: string, args: unknown[]) => {
    await ready();
    return current.call(action, args);
  };

  return {
    ...methods<Actions>(actionNames, request),
    async removeWorktree(path, opts) {
      await ready();
      return current.remote.removeWorktree(path, opts);
    },
    async changes(workspace, signal) {
      await ready(signal);
      return current.call("changes", [workspace], signal);
    },
    get scopedHarnessOptions() { return scopedHarnessOptions; },
    id: hello.id,
    name: hello.name,
    home: hello.home,
    address: hello.address,
    token: hello.token,
    pairing,
    workspaces,
    sessions,
    archived,
    historyBefore: (session) => chats.get(session)?.before(),
    async history(session, before) {
      await ready();
      return historyPages ? current.remote.history(session, before) : { messages: [] };
    },
    get prompts() {
      return promptIndex ? async (session: string, before?: number) => {
        await ready();
        if (!promptIndex) return { rows: [] };
        return current.remote.prompts(session, before);
      } : undefined;
    },
    get prompt() {
      return promptIndex ? async (session: string, message: string) => {
        await ready();
        return promptIndex ? current.remote.prompt(session, message) : undefined;
      } : undefined;
    },
    get usage() {
      return usageReport ? async (session: string) => {
        await ready();
        return usageReport ? current.remote.usage(session) : undefined;
      } : undefined;
    },
    get usageOverview() {
      return usageOverview ? async (filter: UsageFilter) => {
        await ready();
        return usageOverview ? current.remote.usageOverview(filter) : undefined;
      } : undefined;
    },
    connected: () => connection() === "connected",
    connection,
    retry: options.retry,
    close() {
      for (const entry of chats.values()) clearTimeout(entry.idle);
      closeCount++;
      closed = true;
      settle("offline");
      endStreams(current.channel);
      current.channel.close();
    },
    onClose: (listener) => void closeListeners.add(listener),
    async reconnect(channel, secret = hello.token) {
      await attach(channel, secret, hello.id);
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
      const entry = openChat(session);
      entry.gone();
      read(session, entry);
      return entry.chat;
    },
    retainChat(session) {
      const entry = openChat(session);
      entry.viewers++;
      let retained = true;
      return () => {
        if (!retained) return;
        retained = false;
        entry.viewers--;
        // A pane can be replaced within one render without dropping its live stream.
        queueMicrotask(() => letGo(session, entry));
      };
    },
  };
}
