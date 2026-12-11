import type { LocalHost, QueuedPrompt, SessionInfo } from "../host";
import type { AgentChunk } from "../host/messages";
import { isWithin } from "../lib/path";
import { answer, type Channel } from "./rpc";
import type { PairingFeed } from "../host/pairing";
import { summaryOf, type SessionSummary } from "../host/sessions";
import { anotherKoi, type Event, protocolVersion, refusal, type Remote, remoteNames, summaryPage, type SummaryPage, versionMismatch } from "./protocol";

/** Decides a hello: the token to reconnect with, or none for a wrong secret. `local`: the connection is from this machine's loopback. */
export type Admit = (secret: string, local: boolean) => string | undefined;

/** `id`: this install's, not the in-process host's. `pairing`: for local connections. `address`: for remote ones (`Host.address`). */
export type ServeOptions = { id?: string; local?: boolean; pairing?: PairingFeed; address?: string };

type FollowedChat = {
  release?: () => void;
  request?: string;
  reader?: ReadableStreamDefaultReader<AgentChunk>;
  resumed?: boolean;
};

/** Serves `host` on `channel` once its hello is admitted. A device may read files only in the host's home folder and workspaces. */
export function serve(host: LocalHost, channel: Channel, admit: Admit, { id = host.id, local = false, pairing, address }: ServeOptions = {}) {
  // Archived sessions travel with the others, told apart by `archived`: the device splits them again.
  const all = (): SessionInfo[] => [...host.sessions(), ...(host.archived?.() ?? [])];
  // What the device has been told of each session, so a change is one `upsert` and a removal one `remove`, whatever the count.
  // `json` is made when two summaries are compared; an unchanged session keeps its object and costs one comparison.
  const known = new Map<string, { info: SessionInfo; summary: SessionSummary; json?: string }>();
  const jsonOf = (entry: { summary: SessionSummary; json?: string }) => (entry.json ??= JSON.stringify(entry.summary));
  /** The ids a paging walk goes through, from the snapshot it started at; one that is gone by then is skipped (its `remove` was told). */
  let order: string[] = [];
  let seq = 0;
  let told: string | undefined;
  /** The queue each followed chat was last given, to tell its changes. */
  const queues = new Map<string, QueuedPrompt[]>();
  /** Tells the device what changed in the sessions since it was last told, or nothing when `quiet`. */
  const sync = (quiet = false) => {
    const now = new Map(all().map((info) => [info.id, info]));
    for (const id of known.keys()) {
      if (now.has(id)) continue;
      known.delete(id);
      queues.delete(id);
      if (!quiet) publish({ event: "remove", seq: ++seq, id });
    }
    for (const [id, info] of now) {
      const was = known.get(id);
      if (was?.info === info) continue;
      const entry = { info, summary: summaryOf(info) };
      known.set(id, entry);
      if (!quiet && (!was || jsonOf(was) !== jsonOf(entry))) publish({ event: "upsert", seq: ++seq, session: entry.summary });
      if (!quiet && following.has(id) && queues.has(id) && queues.get(id) !== info.queue) {
        queues.set(id, info.queue);
        publish({ event: "queue", session: id, queue: info.queue });
      }
    }
    const workspaces = host.workspaces();
    const json = JSON.stringify(workspaces);
    if (!quiet && told !== undefined && json !== told) publish({ event: "workspaces", workspaces });
    told = json;
  };
  const page = (cursor: number): SummaryPage => {
    const end = cursor + summaryPage;
    const sessions = order.slice(cursor, end).flatMap((id) => known.get(id)?.summary ?? []);
    return { seq, sessions, next: end < order.length ? end : undefined };
  };
  const stops = new Set<() => void>();
  const following = new Map<string, FollowedChat>();
  const terminals = new Map<string, () => void>();
  let paired = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.close();
  };
  const unfollow = (session: string) => {
    const entry = following.get(session);
    if (!entry) return;
    following.delete(session);
    queues.delete(session);
    void entry.reader?.cancel().catch(() => {});
    entry.release?.();
  };
  const roots = () => [host.home, ...host.workspaces(), ...host.sessions().map((session) => session.workspace)];
  const within = (path: string) => {
    if (!isWithin(path, roots())) throw new Error(`${path} is outside ${host.name}'s home folder and workspaces`);
  };

  const remote: Remote = {
    ...host,
    async hello(secret, install, protocol) {
      // Asked for another install: not ours to judge the secret, nor count it a wrong guess.
      if (install !== null && install !== id) throw new Error(anotherKoi);
      const token = admit(secret, local);
      if (!token) throw new Error(refusal);
      if (protocol !== protocolVersion) throw new Error(versionMismatch("device", protocol));
      await host.ready;
      if (closed) throw new Error("The connection is closed");
      paired = true;
      sync(true);
      order = [...known.keys()];
      stops.add(
        host.observe((event) => {
          if (event.type === "lists") sync();
          else if (!following.has(event.session)) return;
          else if (event.type === "message") publish({ event: "message", session: event.session, message: event.message });
          else publish({ event: "turn", session: event.session });
        }),
      );
      if (pairing) {
        const tellPairing = () => publish({ event: "pairing", pairing: pairing.current() });
        stops.add(pairing.observe(tellPairing));
        tellPairing();
      }
      return { id, name: host.name, home: host.home, token, address, protocol: protocolVersion, historyPages: true, chatLeases: true, promptIndex: true, usageReport: host.usage ? true : undefined, usageOverview: host.usageOverview ? true : undefined, search: host.search ? true : undefined, scopedHarnessOptions: host.scopedHarnessOptions, workspaces: host.workspaces(), ...page(0) };
    },
    async summaries(cursor) {
      if (cursor === undefined) order = [...known.keys()];
      return page(cursor ?? 0);
    },
    async readFile(path) {
      within(path);
      return host.readFile(path);
    },
    async listFiles(workspace, dir) {
      within(workspace);
      return host.listFiles(workspace, dir);
    },
    async harnessOptions(agent, selection) {
      if (selection) within(selection.workspace);
      return host.harnessOptions(agent, selection);
    },
    async resume(session, requestId) {
      let entry = following.get(session);
      if (!entry) {
        entry = { release: host.retainChat?.(session) };
        following.set(session, entry);
      }
      entry.request = requestId;
      try {
        const { messages, stream, error, before } = await host.resume(session);
        if (following.get(session) !== entry || entry.request !== requestId) {
          void stream?.cancel().catch(() => {});
          return { messages: [], streaming: false, queue: [] };
        }
        void entry.reader?.cancel().catch(() => {});
        entry.reader = stream?.getReader();
        entry.resumed = true;
        if (entry.reader) void forward(entry, entry.reader, requestId);
        const queue = known.get(session)?.info.queue ?? [];
        queues.set(session, queue);
        return { messages, streaming: Boolean(entry.reader), error, before, queue };
      } catch (error) {
        if (following.get(session) === entry && entry.request === requestId && !entry.resumed) unfollow(session);
        throw error;
      }
    },
    async unfollowChat(session) {
      unfollow(session);
    },
    async removeWorktree(path, opts) {
      return host.removeWorktree(path, opts);
    },
    async usage(session) {
      return host.usage?.(session);
    },
    async usageOverview(filter) {
      return host.usageOverview?.(filter);
    },
    async body(session, message, part) {
      return host.body?.(session, message, part);
    },
    async search(query, options) {
      return (await host.search?.(query, options)) ?? { hits: [] };
    },
    async followTerminal(id, from) {
      terminals.get(id)?.();
      const { stop, end } = host.followTerminal(id, (event) => publish({ event: "terminal", id, ...event }), from);
      terminals.set(id, stop);
      return end;
    },
    async unfollowTerminal(id) {
      terminals.get(id)?.();
      terminals.delete(id);
    },
  };

  const tell = answer<Remote, Event>(channel, remote, remoteNames, {
    close,
    guard: (name) => {
      if (closed) throw new Error("The connection is closed");
      if (!paired && name !== "hello") throw new Error("Not paired");
    },
    // A refused device is dropped.
    failed: (name) => name === "hello" && close(),
  });

  function publish(event: Event) {
    if (closed) return;
    const writing = tell(event);
    if (typeof writing === "boolean") {
      if (!writing) close();
    } else void writing.then((sent) => { if (!sent) close(); });
  }

  async function forward(entry: FollowedChat, reader: ReadableStreamDefaultReader<AgentChunk>, requestId: string) {
    let sequence = 0;
    let sent = true;
    try {
      for (let next; !closed && !(next = await reader.read()).done; ) {
        if (closed || entry.reader !== reader) break;
        const writing = tell({ event: "stream", type: "chunk", requestId, sequence: sequence++, chunk: next.value });
        sent = typeof writing === "boolean" ? writing : await writing;
        if (!sent) {
          // A missing frame can leave a peer waiting indefinitely for the remainder of this turn.
          if (entry.reader === reader) close();
          break;
        }
      }
    } catch {
      // The host may discard a reader when the underlying turn or connection closes.
    } finally {
      const current = entry.reader === reader;
      if (current) entry.reader = undefined;
      if (!sent || closed) await reader.cancel().catch(() => {});
      reader.releaseLock();
      if (sent && !closed) {
        const writing = tell({ event: "stream", type: "end", requestId });
        if (!(typeof writing === "boolean" ? writing : await writing) && current && entry.request === requestId) close();
      }
    }
  }

  channel.onClose(() => {
    closed = true;
    stops.forEach((stop) => stop());
    stops.clear();
    following.forEach((_, session) => unfollow(session));
    terminals.forEach((stop) => stop());
    terminals.clear();
  });
}
