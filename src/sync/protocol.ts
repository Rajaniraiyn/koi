// Calls, events and pairing between a device and its host. The name tables are checked against the types, so an unlisted `Actions` call fails to compile.
import type { WebSocketChatTransportResponse } from "ai";
import type { Actions, HistoryPage, PromptPage, SessionInfo, TerminalEvent, UsageFilter, UsageOverview, UsageReport } from "../host";
import type { AgentChunk, AgentMessage } from "../host/messages";
import type { Pairing } from "../host/pairing";

export type Lists = { workspaces: string[]; sessions: SessionInfo[] };
/** `id`: which Koi, however reached (`Host.id`); `address`: where the device reaches it (`Host.address`). */
export type Hello = Lists & {
  id: string;
  name: string;
  home: string;
  token: string;
  address?: string;
  historyPages?: true;
  chatLeases?: true;
  promptIndex?: true;
  usageReport?: true;
  usageOverview?: true;
  scopedHarnessOptions?: true;
};

export type Remote = Actions & {
  /**
   * Pairs with a pairing code, or reconnects with the token an earlier hello gave. `install`: the id of the Koi the device
   * paired with; a different one answers `anotherKoi` before judging the secret, so only that Koi's refusal unpairs. A Koi
   * older than `install` ignores it and judges the secret as before.
   */
  hello(secret: string, install?: string): Promise<Hello>;
  /** The chat's recent messages and cursor for an older page. While a turn runs its chunks follow as `stream` events under `requestId`, from the turn's start. */
  resume(session: string, requestId: string): Promise<{ messages: AgentMessage[]; streaming: boolean; error?: string; before?: number }>;
  unfollowChat(session: string): Promise<void>;
  history(session: string, before?: number): Promise<HistoryPage>;
  prompts(session: string, before?: number): Promise<PromptPage>;
  prompt(session: string, message: string): Promise<string | undefined>;
  usage(session: string): Promise<UsageReport | undefined>;
  usageOverview(filter: UsageFilter): Promise<UsageOverview | undefined>;
  /** Replays output after UTF-16 offset `from`, then follows live output. The reply reports the offset at subscription. */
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
  removeWorktree: true,
  send: true,
  regenerate: true,
  queue: true,
  editQueued: true,
  moveQueued: true,
  unqueue: true,
  interrupt: true,
  approve: true,
  answerQuestion: true,
  stop: true,
  compact: true,
  models: true,
  setModel: true,
  selectModel: true,
  setEffort: true,
  harnessOptions: true,
  setHarnessOption: true,
  setAgent: true,
  setPermissionMode: true,
  workspaceDefaults: true,
  defaults: true,
  setDefaults: true,
  health: true,
  readFile: true,
  changes: true,
  openTerminal: true,
  archiveSession: true,
  unarchiveSession: true,
  writeTerminal: true,
  resizeTerminal: true,
  closeTerminal: true,
  findFiles: true,
  listFiles: true,
  slashCommands: true,
  startTask: true,
  taskProfile: true,
} satisfies Record<keyof Actions, true>;

export const remoteNames = {
  ...actionNames,
  hello: true, resume: true, unfollowChat: true, history: true, prompts: true, prompt: true, usage: true, usageOverview: true, followTerminal: true, unfollowTerminal: true,
} satisfies Record<keyof Remote, true>;

/** The AI SDK's `WebSocketChatTransport` frames. */
export type StreamFrame =
  | (Omit<Extract<WebSocketChatTransportResponse, { type: "chunk" }>, "chunk"> & { chunk: AgentChunk })
  | Extract<WebSocketChatTransportResponse, { type: "end" }>;
export type Event =
  | ({ event: "lists" } & Lists)
  | { event: "pairing"; pairing?: Pairing }
  | { event: "turn"; session: string }
  /** A reply changed outside any turn (a background run went on): its new state, for the mirror to put in its place. */
  | { event: "message"; session: string; message: AgentMessage }
  | ({ event: "terminal"; id: string } & TerminalEvent)
  | ({ event: "stream" } & StreamFrame);

export const refusal = "Wrong or expired pairing code";
export const refused = (error: unknown) => error instanceof Error && error.message === refusal;
/** A different Koi than the one asked for answered: the machine is not at this route now, which says nothing of its pairing. */
export const anotherKoi = "Another Koi answered in its place";
export const answeredByAnother = (error: unknown) => error instanceof Error && error.message === anotherKoi;
