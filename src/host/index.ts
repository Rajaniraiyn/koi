// One machine's agents: its workspaces (folders) and their sessions, each an
// AI SDK chat over a harness. Clients, here or on another device, use `Host`.
//
// `createHost` only composes the pieces, each with one job: `sessions` (the registry of chats), `prompts` (what a sent
// prompt becomes: a turn, a steer, a queue place), `defaults` (what new sessions start with), `catalog` (what the
// agents say of themselves), `workspaces`, `terminals` and `files`.
import type { Accessor } from "nsh";
import type { ApprovalDecision, HarnessModel, Health, PermissionMode, SlashCommand } from "../harness";
import type { FileEntry, FileMatch } from "../native/find";
import type { Pairing } from "../sync/protocol";
import { type Agent, agents, type Harnesses } from "./agents";
import { createCatalog } from "./catalog";
import type { ChatView } from "./chat-state";
import { createDefaults, type DefaultsChange, type WorkspaceDefaults } from "./defaults";
import { createEvents, type HostEvent } from "./events";
import { type Changes, type FileContent, readFileContent, workspaceChanges } from "./files";
import { type ImageAttachment } from "./images";
import { createPrompts } from "./prompts";
import { createSessions, type SessionInfo } from "./sessions";
import { hostStorage } from "./storage";
import { localSystem, type System } from "./system";
import { type TerminalEvent, terminals } from "./terminals";
import { createWorkspaces, folders, scratchPath } from "./workspaces";

export { agentIds, agents, permissionModesOf } from "./agents";
export type { Agent } from "./agents";
export type { ApprovalDecision, FileEntry, FileMatch, Health, HarnessModel, PermissionMode, SlashCommand };
export type { ChangedFile, Changes, FileContent } from "./files";
export type { TerminalEvent } from "./terminals";
export type { DefaultsChange, WorkspaceDefaults } from "./defaults";
export type { HostEvent } from "./events";
export { type ImageAttachment, imageLimits } from "./images";
export type { QueuedPrompt, SessionInfo } from "./sessions";
export { plainLine, titleLength, titleOf } from "./title";
export { scratchPath } from "./workspaces";

/** What a client calls; the same over the network as here. */
export type Actions = {
  /** The folders in `path`, sorted; the hidden ones (`.name`) only with `hidden`. */
  folders(path: string, hidden?: boolean): Promise<string[]>;
  addWorkspace(path: string): Promise<void>;
  removeSession(session: string): Promise<void>;
  removeWorkspace(path: string): Promise<void>;
  /** A session in `workspace`, with its `workspaceDefaults`. */
  createSession(workspace: string): Promise<string>;
  /** A session in the machine's scratch folder (`scratchPath`), for work outside any workspace. */
  createScratchSession(): Promise<string>;
  /** Switches the session's agent (and so its model), until its first message. */
  setAgent(session: string, agent: Agent): Promise<void>;
  /**
   * Starts a turn, with `images` (`imageLimits`); while one runs, steers it instead: the agent reads `text` mid-turn
   * (images wait for a turn of their own). An agent that reads no messages mid-turn gets it queued, with a note.
   */
  send(session: string, text: string, images?: ImageAttachment[]): Promise<void>;
  /**
   * Runs the session's last turn again for its prompt (Retry, once a turn failed): no second user message, the failed
   * reply dropped, the prompt sent to the agent again. Fails while a turn runs.
   */
  regenerate(session: string): Promise<void>;
  /** Queues a prompt for when the running turn ends (`QueuedPrompt`); with none running, the queue goes now. */
  queue(session: string, text: string, images?: ImageAttachment[]): Promise<void>;
  /** Changes a queued prompt's text. */
  editQueued(session: string, id: string, text: string): Promise<void>;
  /** Moves a queued prompt to `index` in its queue. */
  moveQueued(session: string, id: string, index: number): Promise<void>;
  /** Takes a prompt out of the queue: dropped, or with `send`, sent now (`send`: steering the running turn, else a turn of its own). */
  unqueue(session: string, id: string, send?: boolean): Promise<void>;
  /** Answers a tool approval: `allow` this call, `allow-session` like calls for the rest of the session, or `deny` (`true`/`false`: allow/deny). */
  approve(session: string, approvalId: string, decision: ApprovalDecision | boolean): Promise<void>;
  stop(session: string): Promise<void>;
  /**
   * The models `agent` offers on this machine, asked once per launch: until the agent answers, the list it gave the
   * last launch (kept on the machine), if any; with `fresh`, this launch's, waiting for it.
   */
  models(agent: Agent, fresh?: boolean): Promise<HarnessModel[]>;
  /** Sets the model of the session's next turns (null: the agent's default). */
  setModel(session: string, model: string | null): Promise<void>;
  /** Sets the session's permission mode (an id of its agent's), at once where the agent allows it. */
  setPermissionMode(session: string, mode: string): Promise<void>;
  /** What new sessions in `workspace` start with: what its sessions last used (agent, model, mode), else the machine's `defaults`. */
  workspaceDefaults(workspace: string): Promise<WorkspaceDefaults>;
  /** What new sessions start with in a workspace that remembers nothing: the agent, and each agent's model and mode, as set in Settings (else the last used agent and each agent's own defaults). */
  defaults(): Promise<WorkspaceDefaults & { lastUsed: boolean }>;
  /** Changes the machine's `defaults`. */
  setDefaults(change: DefaultsChange): Promise<void>;
  /**
   * Whether each agent's CLI is installed and signed in: checked once per launch, again with `refresh` (waiting for
   * it). Until the check answers, what the last launch's said (kept on the machine), if any; with `fresh`, this one's.
   */
  health(refresh?: boolean, fresh?: boolean): Promise<Record<Agent, Health>>;
  /** The file at `path` on this machine: its text (`fileLimits`), an image's bytes, or that it is binary or too large; fails for a folder or a missing file. */
  readFile(path: string): Promise<FileContent>;
  /** `workspace`'s uncommitted changes as git sees them (untracked files as added), or that it is no git repository. */
  changes(workspace: string): Promise<Changes>;
  /** Starts a shell of `cols` by `rows` in `workspace`, on this machine: its id. Fails where the machine runs no shells. */
  openTerminal(workspace: string, cols: number, rows: number): Promise<string>;
  /** Types `data` (keys, a paste) into the terminal. */
  writeTerminal(id: string, data: string): Promise<void>;
  resizeTerminal(id: string, cols: number, rows: number): Promise<void>;
  /** Ends the terminal's shell and forgets it. */
  closeTerminal(id: string): Promise<void>;
  /** The files in `workspace` whose paths match `query`, best first (at most `limit`): the composer's `@` mentions. */
  findFiles(workspace: string, query: string, limit?: number): Promise<FileMatch[]>;
  /** What is in the folder `dir` of `workspace` (its path from there, `""` for the workspace) as git sees it, ignored files left out, with each file's change: the files panel's tree. */
  listFiles(workspace: string, dir: string): Promise<FileEntry[]>;
  /** What `agent` offers after `/` in `workspace` (`SlashCommand`), asked once per agent and workspace: a draft's composer has no session yet. */
  slashCommands(agent: Agent, workspace: string): Promise<SlashCommand[]>;
};

export type Host = Actions & {
  /** Which machine it is, whatever it is called: what this device keys what it keeps of the host by. */
  id: string;
  name: string;
  home: string;
  /**
   * A mirror's: the host machine's address on the local network (an IP, no port), as the device reaches it; there a
   * page the host's agent serves on `localhost` is at this address instead. None on the host itself, or from a
   * browser on the host's machine, whose `localhost` is the host's.
   */
  address?: string;
  workspaces: Accessor<string[]>;
  sessions: Accessor<SessionInfo[]>;
  /** A session's chat, read reactively. */
  chat(session: string): ChatView;
  /**
   * Calls `listener` with what the terminal wrote (the tail it keeps, as one `{ data }`), then its output as it comes,
   * and last how it exited (`{ exit }`); a closed or unknown terminal's at once. Returns the unsubscribe.
   */
  terminalOutput(id: string, listener: (event: TerminalEvent) => void): () => void;
  /** A mirror of this machine's own Koi (its browser, a second Koi here): how devices pair with it now. */
  pairing?(): Pairing | undefined;
  /** A remote host's connection. */
  connected?: Accessor<boolean>;
  /** A remote host's connection: up, being retried (calls wait), or given up on (calls fail at once). */
  connection?: Accessor<Connection>;
  /** Tries a remote host's connection again now. */
  retry?(): void;
  close?(): void;
};

/** Where a remote host's connection is: `reconnecting` while its retries last, `offline` once they ran out. */
export type Connection = "connected" | "reconnecting" | "offline";

/**
 * The host of the machine `system` is (this one's by default), known as `id` (what its state is kept under) and shown
 * as `name`.
 */
export function createHost(id: string, name: string, harnesses: Harnesses = agents, system: System = localSystem()) {
  const { home, sandbox } = system;
  const storage = hostStorage(id, name);
  const events = createEvents();
  const defaults = createDefaults(storage, (agent) => harnesses[agent].harness.permissionModes);
  const catalog = createCatalog(storage, harnesses, sandbox);
  const workspaces = createWorkspaces(storage, events);
  const sessions = createSessions(harnesses, sandbox, events, defaults);
  const prompts = createPrompts(sessions);
  const shells = terminals(system.spawnShell);
  // A turn ended: its workspace's files may have changed, which a system that does not watch them reads again.
  sessions.onEnd((id) => {
    const session = sessions.info(id);
    if (session) system.filesChanged(session.workspace);
  });

  const actions: Actions = {
    folders: (path, hidden) => folders(sandbox, path, hidden),
    async addWorkspace(path) {
      workspaces.add(path);
    },
    async removeWorkspace(path) {
      workspaces.remove(path);
      system.closeFiles(path);
    },
    async createSession(workspace) {
      await defaults.loaded;
      return sessions.create(workspace);
    },
    async createScratchSession() {
      const path = scratchPath(home);
      await system.makeFolder(path);
      return actions.createSession(path);
    },
    async setAgent(id, agent) {
      sessions.setAgent(id, agent);
    },
    async removeSession(id) {
      prompts.forget(id);
      sessions.remove(id);
    },
    send: prompts.send,
    regenerate: prompts.regenerate,
    queue: prompts.queue,
    async editQueued(id, prompt, text) {
      prompts.edit(id, prompt, text);
    },
    async moveQueued(id, prompt, index) {
      prompts.move(id, prompt, index);
    },
    unqueue: prompts.take,
    approve: (id, approvalId, answer) => sessions.approve(id, approvalId, answer === true ? "allow" : answer === false ? "deny" : answer),
    stop: prompts.stop,
    models: catalog.models,
    async setModel(id, model) {
      sessions.setModel(id, model ?? undefined);
    },
    setPermissionMode: sessions.setPermissionMode,
    async workspaceDefaults(workspace) {
      await defaults.loaded;
      return defaults.of(workspace);
    },
    async defaults() {
      await defaults.loaded;
      return { ...defaults.of(), lastUsed: defaults.lastUsed() };
    },
    async setDefaults(change) {
      await defaults.loaded;
      defaults.change(change);
    },
    health: catalog.health,
    readFile: (path) => readFileContent(sandbox, path),
    changes: (workspace) => workspaceChanges(system, workspace),
    openTerminal: shells.open,
    async writeTerminal(id, data) {
      shells.write(id, data);
    },
    async resizeTerminal(id, cols, rows) {
      shells.resize(id, cols, rows);
    },
    async closeTerminal(id) {
      shells.close(id);
    },
    findFiles: system.findFiles,
    listFiles: system.listFiles,
    slashCommands: catalog.slashCommands,
  };

  return {
    ...actions,
    id,
    name,
    home,
    workspaces: workspaces.list,
    sessions: sessions.list,
    chat: sessions.chat,
    terminalOutput: shells.subscribe,
    /** As `terminalOutput`, from `from` (what a mirror already has), and where the output ends now: what a mirror resumes a terminal from. */
    followTerminal: (id: string, listener: (event: TerminalEvent) => void, from?: number) => ({ stop: shells.subscribe(id, listener, from), end: shells.end(id) }),
    resume: sessions.resume,
    observe: events.observe,
  } satisfies Host & Record<string, unknown>;
}

export type LocalHost = ReturnType<typeof createHost>;
