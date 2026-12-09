import type { LocalHost } from "../host";
import type { AgentChunk } from "../host/messages";
import { isWithin } from "../lib/path";
import { answer, type Channel } from "./rpc";
import type { PairingFeed } from "../host/pairing";
import { anotherKoi, type Event, type Lists, refusal, type Remote, remoteNames } from "./protocol";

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
  // Archived sessions travel in the same list, told apart by `archived`: the device splits them again.
  const lists = (): Lists => ({ workspaces: host.workspaces(), sessions: [...host.sessions(), ...(host.archived?.() ?? [])] });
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
    void entry.reader?.cancel().catch(() => {});
    entry.release?.();
  };
  const roots = () => [host.home, ...host.workspaces(), ...host.sessions().map((session) => session.workspace)];
  const within = (path: string) => {
    if (!isWithin(path, roots())) throw new Error(`${path} is outside ${host.name}'s home folder and workspaces`);
  };

  const remote: Remote = {
    ...host,
    async hello(secret, install) {
      // Asked for another install: not ours to judge the secret, nor count it a wrong guess.
      if (install !== undefined && install !== id) throw new Error(anotherKoi);
      const token = admit(secret, local);
      if (!token) throw new Error(refusal);
      await host.ready;
      if (closed) throw new Error("The connection is closed");
      paired = true;
      stops.add(
        host.observe((event) => {
          if (event.type === "lists") publish({ event: "lists", ...lists() });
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
      return { id, name: host.name, home: host.home, token, address, historyPages: true, chatLeases: true, promptIndex: true, usageReport: host.usage ? true : undefined, usageOverview: host.usageOverview ? true : undefined, scopedHarnessOptions: host.scopedHarnessOptions, ...lists() };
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
          return { messages: [], streaming: false };
        }
        void entry.reader?.cancel().catch(() => {});
        entry.reader = stream?.getReader();
        entry.resumed = true;
        if (entry.reader) void forward(entry, entry.reader, requestId);
        return { messages, streaming: Boolean(entry.reader), error, before };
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
