import type { UIMessageChunk } from "ai";
import type { LocalHost } from "../host";
import { isWithin } from "../host/files";
import { answer, type Channel } from "./rpc";
import { type Event, type Lists, type PairingFeed, refusal, type Remote, remoteNames } from "./protocol";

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
  const lists = (): Lists => ({ workspaces: host.workspaces(), sessions: host.sessions() });
  const stops = new Set<() => void>();
  /** The chats this connection resumed, each with the turn it follows, if one runs. */
  const following = new Map<string, ReadableStreamDefaultReader<UIMessageChunk> | undefined>();
  /** The terminals this connection follows, each with its unsubscribe. */
  const terminals = new Map<string, () => void>();
  let paired = false;
  /** What a device may read and list: the host's home folder and its workspaces. */
  const roots = () => [host.home, ...host.workspaces(), ...host.sessions().map((session) => session.workspace)];
  const within = (path: string) => {
    if (!isWithin(path, roots())) throw new Error(`${path} is outside ${host.name}'s home folder and workspaces`);
  };

  const remote: Remote = {
    ...host,
    async hello(secret) {
      const token = admit(secret);
      if (!token) throw new Error(refusal);
      paired = true;
      stops.add(
        host.observe((event) => {
          if (event.type === "lists") tell({ event: "lists", ...lists() });
          else if (following.has(event.session)) tell({ event: "turn", session: event.session });
        }),
      );
      // This machine's own browser shows the desktop's pairing code, to pair phones from it.
      if (pairing) {
        const tellPairing = () => tell({ event: "pairing", pairing: pairing.current() });
        stops.add(pairing.observe(tellPairing));
        tellPairing();
      }
      return { name: host.name, home: host.home, token, address, ...lists() };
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
      const { messages, stream } = host.resume(session);
      void following.get(session)?.cancel();
      const reader = stream?.getReader();
      following.set(session, reader);
      if (reader) void forward(reader, requestId);
      return { messages, streaming: Boolean(reader) };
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
    // A device that was refused is dropped.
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
