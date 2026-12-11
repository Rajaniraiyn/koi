import { type ChatTransport, generateId } from "ai";
import { type Accessor, batch, signal, type Signal, untracked } from "nsh";
import { deferred } from "../lib/deferred";
import { sameItems } from "../lib/same";
import type { Actions, Connection, Host, QueuedPrompt, SearchOptions, SessionInfo, TerminalEvent, UsageFilter } from "../host";
import { Chat } from "../host/chat-state";
import type { AgentChunk, AgentMessage } from "../host/messages";
import type { SessionSummary } from "../host/sessions";
import { Scrollback } from "../host/terminals";
import type { Pairing } from "../host/pairing";
import { budgetsFor } from "../lib/budgets";
import { restWhenAway } from "../host/away";
import { actionNames, answeredByAnother, anotherKoi, noViews, protocolVersion, remoteNames, type Event, type Remote, type StreamFrame, type SummaryPage, versionMismatch, type Views } from "./protocol";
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
  retainRun(session: string, run: string): () => void;
  retainOutput(session: string, tool: string): () => void;
  /** The leases the views hold now: chats (every view of a chat counts, a run's and an output's too), the runs whose steps stream, and the tool calls whose live output does. */
  leases(): { chats: number; runs: number; outputs: number };
  /**
   * The app is out of sight (`away`) or shown again. Out of sight, reads that nothing holds are let go, the steps of runs and the
   * live output of tool calls stop streaming (the leases stay with their views), and the parked chats are cut to the wire's away
   * budget. Shown, each chat that a view of a run or an output holds resumes once, so the view catches up from the turn's start.
   */
  rest(away: boolean): void;
  /** The chats parked (kept with no view) and the bytes they hold, as JSON when they were left. */
  parked(): { chats: number; bytes: number };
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
 *
 * A chat nothing holds is parked, not dropped: the host stops sending it (`unfollowChat`) but this device keeps its tail,
 * the last `warm` of them, and no more than `heldBytes` together (the wire's budgets, `lib/budgets.ts`), so showing it again paints at once from
 * memory while one `resume` brings it up to date. A parked chat beyond either bound is the one dropped.
 *
 * What streams of a followed chat is its own, each run's record and what waits on the user. The steps of a subagent or
 * background run (`retainRun`: a docked panel, an expanded agent row) and the live output of a tool call (`retainOutput`: its
 * row is open) stream only while a view holds them; taking one up resumes the chat once, so the view catches up in one update,
 * and letting one go tells the host at once.
 */
type MirroredChat = { chat: Chat; before: Signal<number | undefined>; viewers: number; gone: Signal<boolean>; lastRead: number; /** The views of its runs and tool outputs: how many hold each. */ runs: Map<string, number>; outputs: Map<string, number>; /** The views the host was last told of: what it can send. */ told: Views; /** The size parked, as JSON. */ bytes: number; idle?: ReturnType<typeof setTimeout>; parked?: boolean; /** The host's answer to the resume in flight: leaving the chat waits for it, or the host would answer nothing. */ answering?: Promise<unknown> };
type IncomingStream = { channel: Channel; session: string; stream: ReadableStreamDefaultController<AgentChunk>; sequence: number; end(): void };

/**
 * Mirrors the paired host on `channel`. After a close, calls wait for `reconnect` until `setRetrying(false)` makes it
 * offline; `retry` backs its Reconnect action. `install`: the Koi it must be (a kept machine's id), else any; reconnects
 * hold to the first hello's.
 */
export async function connect(channel: Channel, secret: string, options: { retry?: () => void; idleChat?: number; install?: string; warm?: number; heldBytes?: number } = {}): Promise<Mirror> {
  const idleChat = options.idleChat ?? 60_000;
  const warm = options.warm ?? 4;
  const heldBytes = options.heldBytes ?? budgetsFor({ remote: true }).heldBytes;
  /** The parked chats, least recently left first. */
  const parked: string[] = [];
  const workspaces = signal<string[]>([], { equals: sameItems });
  const sessions = signal<SessionInfo[]>([], { equals: sameItems });
  const archived = signal<SessionInfo[]>([], { equals: sameItems });
  // The sessions as keyed summaries, kept in the order the host listed them, a new one first. A session unchanged keeps its
  // object, so only rows that changed rerun. Archived sessions come among them, told apart by `archived`. The queue is not in
  // a summary: a followed chat has its own (`queues`), the rest show none and their count in `queued`.
  const summaries = new Map<string, SessionSummary>();
  const infos = new Map<string, SessionInfo>();
  const queues = new Map<string, QueuedPrompt[]>();
  /** The last keyed event applied; the next must be `seq + 1`, or the summaries are read again. */
  let seq = 0;
  /** While summaries are being read (`adopt`): the ids seen since, so the ones the host no longer has can go. */
  let seen: Set<string> | undefined;
  /** Set between asking for a fresh snapshot and its first page: events in between are inside that page. */
  let awaitingBase = false;
  const publishSessions = () => {
    const all = [...infos.values()];
    batch(() => {
      sessions.set(all.filter((session) => session.archived === undefined));
      archived.set(all.filter((session) => session.archived !== undefined).sort((a, b) => (b.archived ?? 0) - (a.archived ?? 0)));
    });
  };
  const infoOf = (summary: SessionSummary): SessionInfo => ({ ...summary, queue: queues.get(summary.id) ?? [] });
  /** Puts summary `next` in place; false when it is what the mirror already holds. */
  const place = (next: SessionSummary) => {
    seen?.add(next.id);
    const previous = summaries.get(next.id);
    if (previous && JSON.stringify(previous) === JSON.stringify(next)) return false;
    summaries.set(next.id, next);
    const info = infoOf(next);
    if (infos.has(next.id)) infos.set(next.id, info);
    else {
      const rest = [...infos];
      infos.clear();
      infos.set(next.id, info);
      for (const [id, each] of rest) infos.set(id, each);
    }
    return true;
  };
  const displace = (id: string) => {
    seen?.delete(id);
    queues.delete(id);
    summaries.delete(id);
    return infos.delete(id);
  };
  const setQueue = (id: string, queue: QueuedPrompt[] | undefined) => {
    if (queue ? queues.get(id) === queue : !queues.delete(id)) return;
    if (queue) queues.set(id, queue);
    const summary = summaries.get(id);
    if (summary) infos.set(id, infoOf(summary));
    publishSessions();
  };
  const pairing = signal<Pairing>();
  const chats = new Map<string, MirroredChat>();
  const requests = new Map<string, IncomingStream>();
  const terminals = new Map<string, { listeners: Set<(event: TerminalEvent) => void>; output: Scrollback; received: number }>();
  const closeListeners = new Set<() => void>();
  let name = "The machine";
  let closed = false;
  let closeCount = 0;
  /** The app is out of sight: a lease of a run or a tool's output follows nothing, and the parked chats are cut to the away budget (`rest`). */
  let away = false;
  let historyPages = false;
  let chatLeases = false;
  let promptIndex = false;
  let usageReport = false;
  let usageOverview = false;
  let search = false;
  let scopedHarnessOptions: true | undefined;
  let current: { channel: Channel } & ReturnType<typeof caller<Remote, Event>>;

  const { connection, settle, ready } = connectionState(() => name);

  // While disconnected, `reconnect` resumes instead.
  const resume = (session: string) =>
    void untracked(() => {
      const entry = chats.get(session);
      if (connection() !== "connected" || !entry || entry.parked) return;
      entry.told = viewsOf(entry);
      entry.chat.resumeStream();
    });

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

  /** Takes in the summaries of a page, and, from the last of a walk, drops the ones the host did not list. */
  const adopt = async (first: SummaryPage, link: typeof current) => {
    const mine = ++reading;
    const listed = new Set<string>();
    seen = listed;
    awaitingBase = false;
    seq = first.seq;
    let changed = false;
    for (let page: SummaryPage | undefined = first; page; ) {
      for (const summary of page.sessions) changed = place(summary) || changed;
      if (page.next === undefined) break;
      if (changed) (publishSessions(), (changed = false));
      try {
        page = await link.remote.summaries(page.next);
      } catch {
        // The link went; the reconnect reads the summaries again.
        if (mine === reading) seen = undefined;
        return;
      }
      if (mine !== reading || current !== link) return;
    }
    if (mine !== reading) return;
    seen = undefined;
    for (const id of [...infos.keys()]) if (!listed.has(id)) changed = displace(id) || changed;
    if (changed) publishSessions();
  };
  let reading = 0;
  /** A keyed event skipped a number: read the summaries again from a new snapshot. */
  const resync = () => {
    if (awaitingBase) return;
    awaitingBase = true;
    const link = current;
    link.remote.summaries().then(
      (first) => void (current === link ? adopt(first, link) : (awaitingBase = false)),
      () => void (awaitingBase = false),
    );
  };
  /** Applies one keyed event in order; one that is late (already in a page read) is ignored. */
  const keyed = (number: number, apply: () => boolean) => {
    if (awaitingBase || number <= seq) return;
    if (number !== seq + 1) return resync();
    seq = number;
    if (apply()) publishSessions();
  };

  const heard = (event: Event) => {
    switch (event.event) {
      case "workspaces":
        return workspaces.set(event.workspaces);
      case "upsert":
        return keyed(event.seq, () => place(event.session));
      case "remove":
        return keyed(event.seq, () => displace(event.id));
      case "queue":
        return setQueue(event.session, event.queue);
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

  /** What the views of `entry` follow now: nothing while the app is out of sight, when no one sees a run's steps or a tool's live output (`rest`). */
  const viewsOf = (entry: MirroredChat | undefined): Views => (away ? noViews : { runs: [...(entry?.runs.keys() ?? [])], outputs: [...(entry?.outputs.keys() ?? [])] });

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
      const answer = deferred<void>();
      const asked = chats.get(chatId);
      if (asked) asked.answering = answer.promise;
      try {
        if (asked) asked.told = viewsOf(asked);
        const { messages, streaming, error, before, queue } = await link.call("resume", [chatId, requestId, viewsOf(asked)], abortSignal);
        const entry = chats.get(chatId);
        if (abortSignal?.aborted || current !== link || untracked(connection) !== "connected" || entry?.chat !== chat()) {
          end();
          return null;
        }
        batch(() => {
          chat().messages = messages;
          entry.before.set(before);
          setQueue(chatId, queue);
        });
        if (streaming) return chunks;
        end();
        // A failed turn throws so the mirror shows the host's error and Retry.
        if (error !== undefined) throw new Error(error);
        return null;
      } catch (error) {
        end();
        throw error;
      } finally {
        answer.resolve();
      }
    },
  });

  // With `install`, fails with `anotherKoi` when a different Koi answers, whether it tells (it was asked for `install`) or not.
  async function attach(channel: Channel, secret: string, install?: string) {
    const openedAt = closeCount;
    let ended = false;
    // What reaches us before the hello reply (the keyed events past its page, workspaces, pairing), in order.
    let pending: Event[] | undefined = [];
    const lost = () => `Lost the connection to ${name}`;
    const rpc = caller<Remote, Event>(channel, remoteNames, (event) => {
      if (ended) return;
      if (current?.channel === channel && !closed) heard(event);
      else if (pending && (event.event === "upsert" || event.event === "remove" || event.event === "workspaces" || event.event === "pairing")) pending.push(event);
    }, lost);
    channel.onClose(() => {
      ended = true;
      endStreams(channel);
      if (current?.channel !== channel || closed) return;
      if (connection() === "connected") settle("reconnecting");
      closeListeners.forEach((listener) => listener());
    });
    // A host before the protocol check reads the version as `install` and answers `anotherKoi`: that is its age, not another Koi.
    const hello = await rpc.remote.hello(secret, install ?? null, protocolVersion).catch((error: unknown) => {
      throw install === undefined && answeredByAnother(error) ? new Error(versionMismatch("host", undefined)) : error;
    });
    if (hello.protocol !== protocolVersion) {
      channel.close();
      throw new Error(versionMismatch("host", hello.protocol));
    }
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
    search = !!hello.search;
    scopedHarnessOptions = hello.scopedHarnessOptions;
    name = hello.name;
    const early = pending ?? [];
    pending = undefined;
    batch(() => {
      workspaces.set(hello.workspaces);
      // The queues of chats followed before a reconnect come again with their resumes.
      queues.clear();
      for (const [id, summary] of summaries) infos.set(id, infoOf(summary));
      void adopt(hello, current);
      publishSessions();
      for (const event of early) heard(event);
      settle("connected");
    });
    return hello;
  }

  const hello = await attach(channel, secret, options.install);
  /** `take`: what a view that opens the chat holds, put on it before the host is asked, so the first resume carries it. */
  function openChat(session: string, take?: (entry: MirroredChat) => void): MirroredChat {
    const existing = chats.get(session);
    if (existing) {
      take?.(existing);
      if (existing.parked) {
        // Shown again: what it kept paints at once, and the host sends the rest.
        existing.parked = false;
        parked.splice(parked.indexOf(session), 1);
        resume(session);
      }
      return existing;
    }
    const chat: Chat = new Chat(session, transport(() => chat));
    const entry: MirroredChat = { chat, before: signal<number>(), viewers: 0, gone: signal(false), lastRead: 0, runs: new Map(), outputs: new Map(), told: { runs: [], outputs: [] }, bytes: 0 };
    chats.set(session, entry);
    take?.(entry);
    resume(session);
    return entry;
  }

  /** Stops following `entry` once nothing holds it: no lease, no read within `idleChat`, no turn streaming into it. */
  function letGo(session: string, entry: MirroredChat) {
    if (entry.viewers || entry.idle !== undefined || chats.get(session) !== entry || entry.parked) return;
    entry.parked = true;
    setQueue(session, undefined);
    // The host stops sending it once it has answered a resume in flight (it answers nothing to one it is told to forget).
    void Promise.resolve(entry.answering).then(() => {
      if (entry.parked && chatLeases && untracked(connection) === "connected") void current.remote.unfollowChat(session).catch(() => {});
    });
    parked.push(session);
    entry.bytes = JSON.stringify(entry.chat.messages).length;
    trimParked(session);
  }

  /** The bytes the parked chats hold, together, as JSON when they were parked. */
  const parkedBytes = () => parked.reduce((total, id) => total + (chats.get(id)?.bytes ?? 0), 0);
  /** The oldest parked chats go once there are more than `warm`, or they hold more than `heldBytes` between them (the one just left, `keep`, stays); out of sight, the away budget. */
  function trimParked(keep?: string) {
    const count = away ? Math.min(warm, budgetsFor({ remote: true }).away.warmChats) : warm;
    const bytes = away ? Math.min(heldBytes, budgetsFor({ remote: true }).away.heldBytes) : heldBytes;
    while (parked.length > count || parkedBytes() > bytes) {
      const old = parked.shift() ?? keep ?? "";
      const dropped = chats.get(old);
      chats.delete(old);
      if (!dropped) continue;
      void dropped.chat.dispose();
      dropped.gone.set(true);
    }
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

  /** Whether the host was told of every run and output `entry` holds, so what its views need streams from the turn's start. */
  const covered = (entry: MirroredChat) => {
    const views = viewsOf(entry);
    return views.runs.every((run) => entry.told.runs.includes(run)) && views.outputs.every((tool) => entry.told.outputs.includes(tool));
  };

  /**
   * A view of a run's steps or a tool's output: the chat is held while it is (the steps are a part of its replies), and the
   * host resumes it once, in a microtask so the views of one render take it together, to send what the views need.
   * Letting go narrows what the host sends at once.
   */
  function retainView(session: string, kind: "runs" | "outputs", id: string) {
    const entry = openChat(session, (entry) => {
      entry.viewers++;
      entry[kind].set(id, (entry[kind].get(id) ?? 0) + 1);
    });
    queueMicrotask(() => {
      if (!covered(entry)) resume(session);
    });
    let retained = true;
    return () => {
      if (!retained) return;
      retained = false;
      entry.viewers--;
      const left = (entry[kind].get(id) ?? 1) - 1;
      if (left > 0) entry[kind].set(id, left);
      else {
        entry[kind].delete(id);
        const views = viewsOf(entry);
        entry.told = { runs: entry.told.runs.filter((run) => views.runs.includes(run)), outputs: entry.told.outputs.filter((tool) => views.outputs.includes(tool)) };
        if (!entry.parked && untracked(connection) === "connected") void current.remote.views(session, views).catch(() => {});
      }
      queueMicrotask(() => letGo(session, entry));
    };
  }

  const request = async (action: string, args: unknown[]) => {
    await ready();
    return current.call(action, args);
  };

  const mirror: Mirror = {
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
    async history(session, before, options) {
      await ready();
      return historyPages ? current.remote.history(session, before, options?.previews) : { messages: [] };
    },
    async steps(session, message, ordinal, run) {
      await ready();
      return current.remote.steps(session, message, ordinal, run);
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
    async body(session: string, message: string, part: number) {
      await ready();
      return current.remote.body(session, message, part);
    },
    get search() {
      return search ? async (query: string, options?: SearchOptions) => {
        await ready();
        return search ? current.remote.search(query, options) : { hits: [] };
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
    prefetchChat(session) {
      // Followed like a read without a lease: it loads its tail, and parks after `idleChat` unless a view takes it.
      if (!chats.has(session)) read(session, openChat(session));
    },
    rest(gone) {
      if (away === gone) return;
      away = gone;
      if (!gone) {
        // Shown again: the views that follow a run or an output ask the host for them once, from the turn's start, as when they were taken up.
        for (const [session, entry] of chats) if (!entry.parked && !covered(entry)) resume(session);
        return;
      }
      for (const [session, entry] of chats) {
        // A read nobody holds is let go at once, unless a turn streams into it; what a view of a run or an output follows is told to stop.
        if (entry.idle !== undefined && entry.chat.status !== "submitted" && entry.chat.status !== "streaming") {
          clearTimeout(entry.idle);
          entry.idle = undefined;
          letGo(session, entry);
        }
        if (!entry.parked && (entry.told.runs.length || entry.told.outputs.length)) {
          entry.told = noViews;
          if (untracked(connection) === "connected") void current.remote.views(session, noViews).catch(() => {});
        }
      }
      trimParked();
    },
    parked: () => ({ chats: parked.length, bytes: parkedBytes() }),
    retainChat(session) {
      const entry = openChat(session, (entry) => void entry.viewers++);
      let retained = true;
      return () => {
        if (!retained) return;
        retained = false;
        entry.viewers--;
        // A pane can be replaced within one render without dropping its live stream.
        queueMicrotask(() => letGo(session, entry));
      };
    },
    retainRun: (session, run) => retainView(session, "runs", run),
    retainOutput: (session, tool) => retainView(session, "outputs", tool),
    leases() {
      const total = (counts: Iterable<number>) => [...counts].reduce((sum, count) => sum + count, 0);
      const all = [...chats.values()];
      return {
        chats: total(all.map((entry) => entry.viewers)),
        runs: total(all.flatMap((entry) => [...entry.runs.values()])),
        outputs: total(all.flatMap((entry) => [...entry.outputs.values()])),
      };
    },
  };
  restWhenAway(mirror);
  return mirror;
}
