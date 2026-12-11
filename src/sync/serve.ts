import type { LocalHost, QueuedPrompt, SessionInfo } from "../host";
import { type AgentChunk, type AgentMessage, parentOf } from "../host/messages";
import { previewSteps } from "../host/steps";
import { isWithin } from "../lib/path";
import { answer, type Channel } from "./rpc";
import type { PairingFeed } from "../host/pairing";
import { summaryOf, type SessionSummary } from "../host/sessions";
import { anotherKoi, type Event, noViews, protocolVersion, refusal, type Remote, remoteNames, summaryPage, type SummaryPage, versionMismatch, type Views, viewKey } from "./protocol";
import { merged, viewFilter } from "./views";

/** Decides a hello: the token to reconnect with, or none for a wrong secret. `local`: the connection is from this machine's loopback. */
export type Admit = (secret: string, local: boolean) => string | undefined;

/** `id`: this install's, not the in-process host's. `pairing`: for local connections. `address`: for remote ones (`Host.address`). */
export type ServeOptions = { id?: string; local?: boolean; pairing?: PairingFeed; address?: string; /** How long a view's streamed deltas gather before they go as one (ms); none sends each at once. Default `streamWindow`. */ batch?: number };

/** The window a stream's chunks gather in before they are sent (the wire's 10 to 50 ms: opencode batches at 10, T3 at 50). */
export const streamWindow = 25;

/**
 * A lease of the device on the host, by view (`viewKey`): `chat` is a followed session's stream, with the run and output
 * views it was resumed with; a `run` or `output` view is a mark that its steps or live output are sent.
 */
type View = { kind: "run" | "output"; session: string } | ({ kind: "chat"; session: string } & FollowedChat);
type FollowedChat = {
  release?: () => void;
  request?: string;
  reader?: ReadableStreamDefaultReader<AgentChunk>;
  resumed?: boolean;
  /** The run and output views of this chat, by key; what the stream was begun with is `began`, which no later call adds to. */
  keys: Set<string>;
  began: Views;
  /** The last state of each reply told as a `message` event, so a change no view can see is not sent. */
  told: Map<string, string>;
};

/** Serves `host` on `channel` once its hello is admitted. A device may read files only in the host's home folder and workspaces. */
export function serve(host: LocalHost, channel: Channel, admit: Admit, { id = host.id, local = false, pairing, address, batch = streamWindow }: ServeOptions = {}) {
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
      if (!quiet && chatOf(id) && queues.has(id) && queues.get(id) !== info.queue) {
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
  const following = new Map<string, View>();
  const chatOf = (session: string) => {
    const view = following.get(viewKey("chat", session));
    return view?.kind === "chat" ? view : undefined;
  };
  /** Whether a view of `run` is followed in `session`, which the chat was begun with. */
  const wanted = (session: string, kind: "run" | "output", id: string) => following.has(viewKey(kind, session, id));
  /** Puts the views of `entry` as `views` says, dropping the others; the lease of the chat itself is its own. */
  const setViews = (session: string, entry: FollowedChat, views: Views) => {
    const keys = new Set([...views.runs.map((run) => viewKey("run", session, run)), ...views.outputs.map((tool) => viewKey("output", session, tool))]);
    for (const key of entry.keys) if (!keys.has(key)) (following.delete(key), entry.keys.delete(key));
    for (const key of keys) {
      if (entry.keys.has(key)) continue;
      entry.keys.add(key);
      following.set(key, { kind: key.startsWith("run") ? "run" : "output", session });
    }
  };
  /** `message` without the steps of runs no view follows (kept: what waits on the user), so a background run costs no more than its record. */
  const shown = (session: string, message: AgentMessage): AgentMessage => {
    const parts = message.parts.filter((part) => {
      const run = parentOf(part);
      return !run || wanted(session, "run", run) || ((part.type === "dynamic-tool" || part.type.startsWith("tool-")) && "state" in part && part.state === "approval-requested");
    });
    return parts.length === message.parts.length ? message : { ...message, parts };
  };
  const terminals = new Map<string, () => void>();
  let paired = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.close();
  };
  const unfollow = (session: string) => {
    const entry = chatOf(session);
    if (!entry) return;
    following.delete(viewKey("chat", session));
    setViews(session, entry, noViews);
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
          else if (!chatOf(event.session)) return;
          else if (event.type === "message") {
            const chat = chatOf(event.session);
            const message = shown(event.session, event.message);
            const json = JSON.stringify(message);
            if (chat?.told.get(message.id) === json) return;
            chat?.told.set(message.id, json);
            publish({ event: "message", session: event.session, message });
          } else publish({ event: "turn", session: event.session });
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
    async resume(session, requestId, views = noViews) {
      let entry = chatOf(session);
      if (!entry) {
        entry = { kind: "chat", session, release: host.retainChat?.(session), keys: new Set(), began: noViews, told: new Map() };
        following.set(viewKey("chat", session), entry);
      }
      entry.request = requestId;
      // The views the device holds now, as this stream begins: a run it left is dropped, one it took up has its steps from the turn's start.
      setViews(session, entry, views);
      entry.began = views;
      entry.told.clear();
      const followed = entry;
      try {
        const { messages, stream, error, before } = await host.resume(session);
        if (chatOf(session) !== followed || entry.request !== requestId) {
          void stream?.cancel().catch(() => {});
          return { messages: [], streaming: false, queue: [] };
        }
        void entry.reader?.cancel().catch(() => {});
        entry.reader = stream?.getReader();
        entry.resumed = true;
        if (entry.reader) void forward(session, entry, entry.reader, requestId);
        const queue = known.get(session)?.info.queue ?? [];
        queues.set(session, queue);
        // The reply under way is the host's own, with the steps of every run: a device is sent those of the runs it follows.
        const sent = entry.reader ? messages.map((message, at) => (at === messages.length - 1 && message.role === "assistant" ? shown(session, message) : message)) : messages;
        return { messages: sent, streaming: Boolean(entry.reader), error, before, queue };
      } catch (error) {
        if (chatOf(session) === followed && entry.request === requestId && !entry.resumed) unfollow(session);
        throw error;
      }
    },
    async unfollowChat(session) {
      unfollow(session);
    },
    async views(session, views) {
      const entry = chatOf(session);
      if (!entry) return;
      // Only fewer: what the stream began with is all it can send, and a view taken up again resumes it.
      const kept = new Set([...views.runs.map((run) => viewKey("run", session, run)), ...views.outputs.map((tool) => viewKey("output", session, tool))]);
      for (const key of entry.keys) if (!kept.has(key)) (following.delete(key), entry.keys.delete(key));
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
    async history(session, before, previews) {
      const page = await host.history?.(session, before);
      if (!page) return { messages: [] };
      const first = page.start;
      if (!previews || first === undefined) return page;
      // A reply still being written (the page's last, in a running turn) is whole: its steps are still arriving.
      const messages = page.messages.map((message, at) => (page.live && at === page.messages.length - 1 ? message : previewSteps(message, first + at)));
      return { ...page, messages };
    },
    async steps(session, message, ordinal, run) {
      return (await host.steps?.(session, message, ordinal, run)) ?? [];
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

  async function forward(session: string, entry: FollowedChat, reader: ReadableStreamDefaultReader<AgentChunk>, requestId: string) {
    let sequence = 0;
    let sent = true;
    // The views this stream began with, less those given up since: the steps and live outputs a device is sent.
    const through = viewFilter({
      run: (run) => entry.began.runs.includes(run) && wanted(session, "run", run),
      output: (tool) => entry.began.outputs.includes(tool) && wanted(session, "output", tool),
    });
    // Chunks gather for `batch` ms and go in order, words of one part as one: a burst of deltas is one frame, not one each.
    let queue: AgentChunk[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let writing: Promise<void> | undefined;
    const write = async (chunks: AgentChunk[]) => {
      for (const chunk of chunks) {
        if (!sent || closed || entry.reader !== reader) return;
        const wrote = tell({ event: "stream", type: "chunk", requestId, sequence: sequence++, chunk });
        sent = typeof wrote === "boolean" ? wrote : await wrote;
        if (!sent) {
          // A missing frame can leave a peer waiting indefinitely for the remainder of this turn.
          if (entry.reader === reader) close();
          void reader.cancel().catch(() => {});
          return;
        }
      }
    };
    // A write starts at once when none is under way, else after it: frames go out in order, each accepted before the next.
    const drain = () => {
      clearTimeout(timer);
      timer = undefined;
      const chunks = queue;
      queue = [];
      const next = writing ? writing.then(() => write(chunks)) : write(chunks);
      writing = next;
      void next.finally(() => void (writing === next && (writing = undefined)));
      return next;
    };
    const add = (chunk: AgentChunk) => {
      const joined = merged(queue.at(-1), chunk);
      if (joined) queue[queue.length - 1] = joined;
      else queue.push(chunk);
      if (batch <= 0) return drain();
      timer ??= setTimeout(() => void drain(), batch);
    };
    try {
      for (let next; !closed && !(next = await reader.read()).done; ) {
        if (closed || entry.reader !== reader || !sent) break;
        for (const chunk of through(next.value)) await add(chunk);
      }
    } catch {
      // The host may discard a reader when the underlying turn or connection closes.
    } finally {
      await drain();
      const current = entry.reader === reader;
      if (current) entry.reader = undefined;
      if (!sent || closed) await reader.cancel().catch(() => {});
      reader.releaseLock();
      if (sent && !closed) {
        const wrote = tell({ event: "stream", type: "end", requestId });
        if (!(typeof wrote === "boolean" ? wrote : await wrote) && current && entry.request === requestId) close();
      }
    }
  }

  channel.onClose(() => {
    closed = true;
    stops.forEach((stop) => stop());
    stops.clear();
    for (const view of [...following.values()]) if (view.kind === "chat") unfollow(view.session);
    terminals.forEach((stop) => stop());
    terminals.clear();
  });
}
