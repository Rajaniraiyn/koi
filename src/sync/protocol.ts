// Calls, events and pairing between a device and its host. The name tables are checked against the types, so an unlisted `Actions` call fails to compile.
import type { WebSocketChatTransportResponse } from "ai";
import type { Actions, HistoryPage, PromptPage, QueuedPrompt, SearchOptions, SearchPage, TerminalEvent, UsageFilter, UsageOverview, UsageReport } from "../host";
import type { AgentChunk, AgentMessage, AgentPart } from "../host/messages";
import type { SessionSummary } from "../host/sessions";
import type { Pairing } from "../host/pairing";

/**
 * The wire's version. A host and a device that differ answer a clear error instead of a broken mirror: the host refuses a
 * hello that does not name its version, the device one whose reply does not. Bump it with any change to calls or events.
 */
export const protocolVersion = 5;
/**
 * What a device's views follow of a session, by id: the runs whose steps stream (a docked subagent, an expanded agent row)
 * and the tool calls whose live output streams (an expanded row). The session's own chunks, every run's record and
 * everything waiting on the user (`needs`) come with the chat's follow whatever this says.
 */
export type Views = { runs: string[]; outputs: string[] };
export const noViews: Views = { runs: [], outputs: [] };
/** One lease of the host's per view, by kind, session and id: what `serve` keeps `following` by. */
export const viewKey = (kind: "chat" | "run" | "output", session: string, id = "") => `${kind}\n${session}\n${id}`;

/** Summaries per page: `hello` carries the first, `summaries` the rest. */
export const summaryPage = 64;
export const versionMismatch = (peer: "host" | "device", theirs: number | undefined) =>
  `This Koi speaks protocol ${protocolVersion} but the ${peer} speaks ${theirs ?? "an older one"}: update the Koi that is behind`;
/** Whether `error` is a version mismatch (either end's): retrying cannot help until one end is updated. */
export const mismatched = (error: unknown) => error instanceof Error && error.message.startsWith("This Koi speaks protocol ");

/**
 * A page of the session summaries (archived ones too, told apart by `archived`). `seq`: the last keyed event the page
 * includes, so the events that follow it on the link continue from `seq + 1`. `next`: the cursor of the next page, none at the end.
 */
export type SummaryPage = { seq: number; sessions: SessionSummary[]; next?: number };
/** `id`: which Koi, however reached (`Host.id`); `address`: where the device reaches it (`Host.address`). */
export type Hello = SummaryPage & {
  workspaces: string[];
  protocol: number;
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
  search?: true;
  scopedHarnessOptions?: true;
};

export type Remote = Actions & {
  /**
   * Pairs with a pairing code, or reconnects with the token an earlier hello gave. `install`: the id of the Koi the device
   * paired with; a different one answers `anotherKoi` before judging the secret, so only that Koi's refusal unpairs. A Koi
   * older than `install` ignores it and judges the secret as before.
   */
  hello(secret: string, install: string | null, protocol: number): Promise<Hello>;
  /** The summaries from `cursor` (a `next`), or from the start of a fresh snapshot when none: how a mirror reads the pages after `hello`'s and recovers from a gap in the keyed events. */
  summaries(cursor?: number): Promise<SummaryPage>;
  /**
   * The chat's recent messages and cursor for an older page, and its queued prompts (`queue` events follow their changes).
   * While a turn runs its chunks follow as `stream` events under `requestId`, from the turn's start: the session's own, each
   * run's record, what waits on the user, and the steps and live outputs of `views` only. Following more runs resumes again.
   */
  resume(session: string, requestId: string, views: Views): Promise<{ messages: AgentMessage[]; streaming: boolean; error?: string; before?: number; queue: QueuedPrompt[] }>;
  unfollowChat(session: string): Promise<void>;
  /** Narrows what a followed chat streams to `views` (a view went): immediately, with no replay. A view not in the resume that began the stream cannot be added here. */
  views(session: string, views: Views): Promise<void>;
  /** A page of the transcript; `previews`: the steps of finished replies' runs come cut (`previewSteps`), the whole run read by `steps`. */
  history(session: string, before?: number, previews?: boolean): Promise<HistoryPage>;
  /** The whole steps of `run` in the reply `message` at `ordinal` (`Host.steps`). */
  steps(session: string, message: string, ordinal: number, run: string): Promise<AgentPart[]>;
  prompts(session: string, before?: number): Promise<PromptPage>;
  prompt(session: string, message: string): Promise<string | undefined>;
  usage(session: string): Promise<UsageReport | undefined>;
  usageOverview(filter: UsageFilter): Promise<UsageOverview | undefined>;
  /** The host's transcript search (`Host.search`), where its hello says it has one. */
  search(query: string, options?: SearchOptions): Promise<SearchPage>;
  /** A tool call's whole output, of which the messages a device holds carry a preview (`Host.body`). */
  body(session: string, message: string, part: number): Promise<unknown>;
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
  hello: true, summaries: true, resume: true, unfollowChat: true, views: true, history: true, steps: true, prompts: true, prompt: true, usage: true, usageOverview: true, search: true, body: true, followTerminal: true, unfollowTerminal: true,
} satisfies Record<keyof Remote, true>;

/** The AI SDK's `WebSocketChatTransport` frames. */
export type StreamFrame =
  | (Omit<Extract<WebSocketChatTransportResponse, { type: "chunk" }>, "chunk"> & { chunk: AgentChunk })
  | Extract<WebSocketChatTransportResponse, { type: "end" }>;
export type Event =
  | { event: "workspaces"; workspaces: string[] }
  /** A session's summary changed or appeared; `seq` counts these and `remove` events from the hello's, one by one: a skipped number tells the mirror to read the summaries again. */
  | { event: "upsert"; seq: number; session: SessionSummary }
  | { event: "remove"; seq: number; id: string }
  /** The queued prompts of a followed chat changed. */
  | { event: "queue"; session: string; queue: QueuedPrompt[] }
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
