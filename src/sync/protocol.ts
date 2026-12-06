// What a paired device and its host say to each other: the calls (the host's `Actions`, and the few of the protocol's
// own), the events the host tells unasked, and the pairing both ends know. The names are tables checked against the
// types, so a call added to `Actions` and not listed here does not compile.
import type { WebSocketChatTransportResponse } from "ai";
import type { Actions, SessionInfo, TerminalEvent } from "../host";
import type { AgentMessage } from "../host/messages";

export type Lists = { workspaces: string[]; sessions: SessionInfo[] };
/**
 * `id`: which Koi it is, however it was reached (`Host.id`); `address`: where the device reaches the host on the
 * network (`Host.address`), when it is on another machine.
 */
export type Hello = Lists & { id: string; name: string; home: string; token: string; address?: string };

/** What a host answers: its actions, and the protocol's own. */
export type Remote = Actions & {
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

export const actionNames = {
  folders: true,
  addWorkspace: true,
  removeWorkspace: true,
  createSession: true,
  createScratchSession: true,
  removeSession: true,
  send: true,
  regenerate: true,
  queue: true,
  editQueued: true,
  moveQueued: true,
  unqueue: true,
  approve: true,
  stop: true,
  models: true,
  setModel: true,
  setAgent: true,
  setPermissionMode: true,
  workspaceDefaults: true,
  defaults: true,
  setDefaults: true,
  health: true,
  readFile: true,
  changes: true,
  openTerminal: true,
  writeTerminal: true,
  resizeTerminal: true,
  closeTerminal: true,
  findFiles: true,
  listFiles: true,
  slashCommands: true,
} satisfies Record<keyof Actions, true>;

export const remoteNames = { ...actionNames, hello: true, resume: true, followTerminal: true, unfollowTerminal: true } satisfies Record<keyof Remote, true>;

/** How devices pair with a desktop now: its address and one-use code. */
export type Pairing = { address: string; code: string; expires: number };
/** A desktop's pairing code as it changes, which it shows to its own browser too. */
export type PairingFeed = { current(): Pairing | undefined; observe(listener: () => void): () => void };

/** A resumed turn's chunks, numbered, then its end: the AI SDK's `WebSocketChatTransport` frames. */
export type StreamFrame = Extract<WebSocketChatTransportResponse, { type: "chunk" | "end" }>;
export type Event =
  | ({ event: "lists" } & Lists)
  | { event: "pairing"; pairing?: Pairing }
  | { event: "turn"; session: string }
  | ({ event: "terminal"; id: string } & TerminalEvent)
  | ({ event: "stream" } & StreamFrame);

/** What a host answers a secret it does not know: a device told so holds no pairing (`refused`). */
export const refusal = "Wrong or expired pairing code";
export const refused = (error: unknown) => error instanceof Error && error.message === refusal;
