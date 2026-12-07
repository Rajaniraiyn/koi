import type { UIMessageChunk } from "ai";
import type { LocalHost } from "../host";
import { isWithin } from "../lib/path";
import { answer, type Channel } from "./rpc";
import type { PairingFeed } from "../host/pairing";
import { type Event, type Lists, refusal, type Remote, remoteNames } from "./protocol";

/** Decides a hello: the token to reconnect with, or none for a wrong secret. `local`: the connection is from this machine's loopback. */
export type Admit = (secret: string, local: boolean) => string | undefined;

/** `id`: this install's, not the in-process host's. `pairing`: for local connections. `address`: for remote ones (`Host.address`). */
export type ServeOptions = { id?: string; local?: boolean; pairing?: PairingFeed; address?: string };

/** Serves `host` on `channel` once its hello is admitted. A device may read files only in the host's home folder and workspaces. */
export function serve(host: LocalHost, channel: Channel, admit: Admit, { id = host.id, local = false, pairing, address }: ServeOptions = {}) {
  const lists = (): Lists => ({ workspaces: host.workspaces(), sessions: host.sessions() });
  const stops = new Set<() => void>();
  const following = new Map<string, ReadableStreamDefaultReader<UIMessageChunk> | undefined>();
  const terminals = new Map<string, () => void>();
  let paired = false;
  const roots = () => [host.home, ...host.workspaces(), ...host.sessions().map((session) => session.workspace)];
  const within = (path: string) => {
    if (!isWithin(path, roots())) throw new Error(`${path} is outside ${host.name}'s home folder and workspaces`);
  };

  const remote: Remote = {
    ...host,
    async hello(secret) {
      const token = admit(secret, local);
      if (!token) throw new Error(refusal);
      paired = true;
      stops.add(
        host.observe((event) => {
          if (event.type === "lists") tell({ event: "lists", ...lists() });
          else if (following.has(event.session)) tell({ event: "turn", session: event.session });
        }),
      );
      if (pairing) {
        const tellPairing = () => tell({ event: "pairing", pairing: pairing.current() });
        stops.add(pairing.observe(tellPairing));
        tellPairing();
      }
      return { id, name: host.name, home: host.home, token, address, ...lists() };
    },
    async readFile(path) {
      within(path);
      return host.readFile(path);
    },
    async listFiles(workspace, dir) {
      within(workspace);
      return host.listFiles(workspace, dir);
    },
    async resume(session, requestId) {
      const { messages, stream, error } = host.resume(session);
      void following.get(session)?.cancel();
      const reader = stream?.getReader();
      following.set(session, reader);
      if (reader) void forward(reader, requestId);
      return { messages, streaming: Boolean(reader), error };
    },
    async followTerminal(id, from) {
      terminals.get(id)?.();
      const { stop, end } = host.followTerminal(id, (event) => tell({ event: "terminal", id, ...event }), from);
      terminals.set(id, stop);
      return end;
    },
    async unfollowTerminal(id) {
      terminals.get(id)?.();
      terminals.delete(id);
    },
  };

  const tell = answer<Remote, Event>(channel, remote, remoteNames, {
    guard: (name) => {
      if (!paired && name !== "hello") throw new Error("Not paired");
    },
    // A refused device is dropped.
    failed: (name) => name === "hello" && channel.close(),
  });

  async function forward(reader: ReadableStreamDefaultReader<UIMessageChunk>, requestId: string) {
    let sequence = 0;
    for (let next; !(next = await reader.read()).done; ) tell({ event: "stream", type: "chunk", requestId, sequence: sequence++, chunk: next.value });
    tell({ event: "stream", type: "end", requestId });
  }

  channel.onClose(() => {
    stops.forEach((stop) => stop());
    following.forEach((reader) => void reader?.cancel());
    terminals.forEach((stop) => stop());
  });
}
