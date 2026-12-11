// One machine's agents: its workspaces and their sessions. Clients, here or on another device, use `Host`.
import { type Accessor, computed } from "nsh";
import { sameItems } from "../lib/same";
import { withNativeValue, type Effort, type NativeOption, type OptionValue } from "../harness/settings";
import type { ApprovalDecision, HarnessModel, Health, PermissionMode, SlashCommand } from "../harness";
import type { QuestionReply } from "../harness/question";
import type { FileEntry, FileMatch } from "../native/find";
import type { Pairing } from "./pairing";
import { type Agent, agents, eachAgent, isAgent, type Harnesses } from "./agents";
import { createCatalog } from "./catalog";
import type { ChatView } from "./chat-state";
import { createDefaults, type DefaultsChange, type WorkspaceDefaults } from "./defaults";
import { createEvents, type HostEvent } from "./events";
import { type Changes, type FileContent, readFileContent, workspaceChanges } from "./files";
import type { Attachment } from "./attachments";
import { createPrompts } from "./prompts";
import { createSessions, type SessionInfo, type SessionsOptions, type ConfirmedSelection } from "./sessions";
import type { HistoryPage, PromptEntry, PromptPage, SearchOptions, SearchPage, SessionStorage, UsageFilter, UsageOverview, UsageReport } from "./session-store";
import { hostStorage } from "./storage";
import { localSystem, type System } from "./system";
import { keptTerminals, type TerminalEvent, terminals } from "./terminals";
import { createWorkspaces, folders, scratchPath } from "./workspaces";
import { accessOfMode, permissionModesIn } from "../harness/access";
import type { AgentPart, Origin } from "./messages";
import { restWhenAway } from "./away";
import { createLedger } from "./delegate/ledger";
import { createPolicy } from "./delegate/policy";
import type { TaskProfile, TaskRequest, TaskStart } from "./delegate/protocol";
import { workspaceIdentity } from "./delegate/identity";
import { resultFiles } from "./delegate/results";
import { createDelegation } from "./delegate/service";
import { createTarget } from "./delegate/target";
import { delegationInstructions, delegationTools } from "./delegate/tools";
import { sessionTools } from "./tools";
import { createWorktrees, type Worktrees } from "./worktree";
import { createArchive } from "./archive";

export { agentIds, agents, defaultAgent, interruptsOf, permissionModesOf } from "./agents";
export type { Agent, Harnesses } from "./agents";
export type { QuestionReply };
export type { ApprovalDecision, FileEntry, FileMatch, Health, HarnessModel, PermissionMode, SlashCommand };
export type { ChangedFile, Changes, FileContent } from "./files";
export type { TerminalEvent } from "./terminals";
export type { DefaultsChange, WorkspaceDefaults } from "./defaults";
export type { HostEvent } from "./events";
export { type Attachment, attachmentLimits } from "./attachments";
export { busy, type QueuedPrompt, type SessionInfo } from "./sessions";
export type { HistoryPage, PromptEntry, PromptPage, SearchHit, SearchOptions, SearchPage, UsageFilter, UsageOverview, UsageReport } from "./session-store";
export { titleOf } from "./title";
export type { TaskProfile, TaskRequest, TaskStart } from "./delegate/protocol";
export type { Access } from "../harness/access";
export { scratchPath } from "./workspaces";

/** What a client calls; the same over the network as here. */
export type Actions = {
  /** The folders in `path`, sorted; hidden (`.name`) ones only with `hidden`. */
  folders(path: string, hidden?: boolean): Promise<string[]>;
  addWorkspace(path: string): Promise<void>;
  removeSession(session: string): Promise<void>;
  /**
   * Archives an idle session: it leaves the session list for `archived`, keeping everything, its transcript and its
   * terminals' tails compressed into one blob, its agent's own record archived where the runtime keeps one, and its
   * isolated checkout removed when clean (kept, flagged, when it holds work).
   */
  archiveSession(session: string): Promise<void>;
  /** Brings an archived session back exactly as it was. */
  unarchiveSession(session: string): Promise<void>;
  removeWorktree(path: string, opts?: { discard?: boolean }): Promise<{ removed: boolean; reason?: string }>;
  removeWorkspace(path: string): Promise<void>;
  /** A session in `workspace`, with its `workspaceDefaults`. */
  createSession(workspace: string): Promise<string>;
  /** A session in the machine's scratch folder (`scratchPath`), for work outside any workspace. */
  createScratchSession(): Promise<string>;
  /** Switches the harness before the first prompt, using its workspace defaults. */
  setAgent(session: string, agent: Agent): Promise<void>;
  /**
   * Starts a turn, with `files` (`attachmentLimits`); while one runs, steers it instead: the agent reads `text` and
   * `files` mid-turn. An agent that reads no messages mid-turn gets it queued, files and all, with a note.
   */
  send(session: string, text: string, files?: Attachment[], origin?: Origin): Promise<void>;
  /**
   * Runs the session's last turn again for its prompt (Retry, once a turn failed): no second user message, the failed
   * reply dropped, the prompt sent to the agent again. Fails while a turn runs.
   */
  regenerate(session: string): Promise<void>;
  /** Queues a prompt for when the running turn ends. An idle queue runs unless held after a stop, error, or restart. */
  queue(session: string, text: string, files?: Attachment[]): Promise<void>;
  /** Changes a queued prompt's text. */
  editQueued(session: string, id: string, text: string): Promise<void>;
  /** Moves a queued prompt to `index` in its queue. */
  moveQueued(session: string, id: string, index: number): Promise<void>;
  /** Takes a prompt out of the queue: dropped, or with `send`, sent now (`send`: steering the running turn, else a turn of its own). */
  unqueue(session: string, id: string, send?: boolean): Promise<void>;
  /**
   * Sends at once what is waiting for the agent, `id` being a steer it has not read (a `data-steer` part) or a queued prompt
   * (either with its files), interrupting its step: Claude Code reads it now with its turn going on, Codex and ACP agents have
   * their turn stopped and get it as a turn of its own. Only once per `id`; where the harness cannot interrupt
   * (`Harness.interrupts`) a queued prompt is steered as `unqueue(.., true)` does, and a steer is left as it is.
   */
  interrupt(session: string, id: string): Promise<void>;
  /** Answers a tool approval: `allow` this call, `allow-session` like calls for the rest of the session, or `deny` (`true`/`false`: allow/deny). */
  approve(session: string, approvalId: string, decision: ApprovalDecision | boolean): Promise<void>;
  /**
   * Answers an agent's question (`data-question`): `answers` by question id, or `cancelled: true` to skip it. The first reply
   * that fits wins; one that does not (a missing required answer, a choice the question lacks) fails, and a question already over is ignored.
   */
  answerQuestion(session: string, requestId: string, reply: QuestionReply): Promise<void>;
  stop(session: string): Promise<void>;
  /** Has the agent compact its conversation (a harness with `context.compact`) while it is idle: the compaction is a turn of the agent's own that the chat follows. */
  compact(session: string): Promise<void>;
  /**
   * The models `agent` offers on this machine, asked once per launch: until the agent answers, the list it gave the
   * last launch (kept on the machine), if any; with `fresh`, this launch's, waiting for it.
   */
  models(agent: Agent, fresh?: boolean, refresh?: boolean): Promise<HarnessModel[]>;
  /** Selects the starting model. Null selects the harness default. */
  setModel(session: string, model: string | null): Promise<void>;
  /** Changes harness and model atomically. An omitted model uses the workspace default when switching harnesses. */
  selectModel(session: string, selection: { agent: Agent; model?: string | null; confirmed?: ConfirmedSelection }): Promise<void>;
  harnessOptions(agent: Agent, selection?: { workspace: string; model?: string; session?: string }): Promise<NativeOption[]>;
  setHarnessOption(session: string, key: string, value: OptionValue): Promise<void>;
  setEffort(session: string, effort: Effort): Promise<void>;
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
  health(refresh?: boolean, fresh?: boolean, agent?: Agent): Promise<Partial<Record<Agent, Health>>>;
  /** The file at `path` on this machine: its text (`fileLimits`), an image's bytes, or that it is binary or too large; fails for a folder or a missing file. */
  readFile(path: string): Promise<FileContent>;
  /** `workspace`'s uncommitted changes as git sees them (untracked files as added), or that it is no git repository. */
  changes(workspace: string): Promise<Changes>;
  /**
   * The shell `id` names on this machine, `cols` by `rows`: running, as it is; else (ended, or an earlier launch's) a new
   * one in the folder it was last in, below what it printed; else a new one in `workspace`. Its id (a new one's without
   * `id`). Fails where the machine runs no shells.
   */
  openTerminal(workspace: string, cols: number, rows: number, id?: string, session?: string): Promise<string>;
  /** Types `data` (keys, a paste) into the terminal. */
  writeTerminal(id: string, data: string): Promise<void>;
  resizeTerminal(id: string, cols: number, rows: number): Promise<void>;
  /** Ends the terminal's shell and forgets it, what is kept of it for later launches too. */
  closeTerminal(id: string): Promise<void>;
  /** The files in `workspace` whose paths match `query`, best first (at most `limit`): the composer's `@` mentions. */
  findFiles(workspace: string, query: string, limit?: number): Promise<FileMatch[]>;
  /** What is in the folder `dir` of `workspace` (its path from there, `""` for the workspace) as git sees it, ignored files left out, with each file's change: the files panel's tree. */
  listFiles(workspace: string, dir: string): Promise<FileEntry[]>;
  /** What `agent` offers after `/` in `workspace` (`SlashCommand`), asked once per agent and workspace: a draft's composer has no session yet. */
  slashCommands(agent: Agent, workspace: string): Promise<SlashCommand[]>;
  /**
   * Starts a task an agent on another machine delegates: an ordinary session in `request.workspace` (one of this machine's),
   * in the widest permission mode within `request.access`, with `request.prompt` sent as its first message. The same
   * `clientRequestId` returns the session the first call started. The child runs on this machine; the caller only follows it.
   */
  startTask(request: TaskRequest): Promise<TaskStart>;
  /** What a delegating machine needs to choose: this machine's OS, workspaces (with their repository identity) and agents with models. */
  taskProfile(): Promise<TaskProfile>;
};

export type Host = Omit<Actions, "changes"> & {
  /** Cancels a superseded inspection where the host or transport supports it. */
  changes(workspace: string, signal?: AbortSignal): Promise<Changes>;
  scopedHarnessOptions?: true;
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
  /** The sessions, archived ones apart (`archived`). */
  sessions: Accessor<SessionInfo[]>;
  /** The archived sessions, most recently archived first: the Archived view's. */
  archived?: Accessor<SessionInfo[]>;
  /** A session's chat, read reactively. */
  chat(session: string): ChatView;
  /** Pins a view's in-memory chat until cleanup. Agent execution belongs to the host. */
  retainChat?(session: string): () => void;
  /** Takes up the steps of the subagent or background run `run` of `session` (a view of that run: a docked panel, an expanded agent row) until cleanup; a mirror streams them only meanwhile. A host with all of its own data has none. */
  retainRun?(session: string, run: string): () => void;
  /** Takes up the live output of the tool call `tool` of `session` (its row is expanded) until cleanup; a mirror streams it only meanwhile. */
  retainOutput?(session: string, tool: string): () => void;
  /** Reads the newest page of `session` ahead of its view (hover, focus, a neighbour of the one shown), keeping it warm; never throws. */
  prefetchChat?(session: string): void;
  historyBefore?(session: string): number | undefined;
  /**
   * The page of messages before `before` (the newest when none). `previews`: a finished reply's subagent steps come as the
   * last one of each run (`previewSteps`), the whole run read by `steps` when a view of it opens (`completeRun`); a host that
   * keeps its pages as they are says nothing of it.
   */
  history?(session: string, before?: number, options?: { previews?: boolean }): Promise<HistoryPage>;
  /** The steps of `run` in the reply `message` at `ordinal` (a previewed run's mark, `elidedOf`), whole; none where that place holds another message or this host cannot read it. */
  steps?(session: string, message: string, ordinal: number, run: string): Promise<AgentPart[]>;
  prompts?(session: string, before?: number): Promise<PromptPage>;
  /** Every prompt of `session`, oldest first, in one cheap read (the conversation's rail). A host without it is paged through `prompts`. */
  promptIndex?(session: string): Promise<PromptEntry[]>;
  prompt?(session: string, message: string): Promise<string | undefined>;
  usage?(session: string): Promise<UsageReport | undefined>;
  usageOverview?(filter: UsageFilter): Promise<UsageOverview | undefined>;
  /** Searches every transcript on this machine for the words of `query` (any case, all in one part): the store scans, off the JS thread. A host without storage, or a mirror of one that cannot, has none. */
  search?(query: string, options?: SearchOptions): Promise<SearchPage>;
  /** The whole `output` of the tool call at `part` of `message` in `session`, of which a held page has only a preview (`ToolBody`); none where it is not kept apart or this host cannot read it. */
  body?(session: string, message: string, part: number): Promise<unknown>;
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
  /** This machine's isolated checkouts (made for delegated tasks); a remote host's are not reached from here. */
  worktrees?: Pick<Worktrees, "list" | "info" | "remove"> & { sweep(): ReturnType<Worktrees["sweep"]> };
};

/** Where a remote host's connection is: `reconnecting` while its retries last, `offline` once they ran out. */
export type Connection = "connected" | "reconnecting" | "offline";

/**
 * What a host knows of the other machines (the app's registry, outside `host/`): `hosts` lists them, and its agents may
 * delegate to the ones the user enabled. A host given none offers its agents no delegation tools. `poll` and `backoff` pace its followers.
 */
export type HostLinks = { hosts(): Host[]; poll?: number; quiet?: number; backoff?(attempt: number): number; startWait?: number };

/** The host of the machine `system` is (this one's by default): `id` keys its stored state, `name` is shown. */
export function createHost(id: string, name: string, overrides: Harnesses = {}, system: System = localSystem(), sessionStorage?: SessionStorage, links?: HostLinks, options: SessionsOptions = {}) {
  const { home, sandbox } = system;
  const harnesses = eachAgent((agent) => overrides[agent] ?? agents[agent]);
  const storage = hostStorage(id);
  const events = createEvents();
  const defaults = createDefaults(storage, (agent) => harnesses[agent].harness.permissionModes, (agent) => harnesses[agent].harness.options ?? []);
  const catalog = createCatalog(storage, harnesses, sandbox, home, async (agent) => {
    await defaults.loaded;
    return defaults.of().agents[agent].options;
  });
  const workspaces = createWorkspaces(storage, events);
  const ledger = createLedger(sessionStorage);
  const policy = createPolicy(storage);
  const sessions = createSessions(harnesses, system, events, defaults, sessionStorage, catalog, {
    tools: (session, workspace) => sessionTools(workspace, links && !target.isDelegated(session) ? delegationTools(delegation, session) : {}),
    instructions: (session) => (links && !target.isDelegated(session) ? delegationInstructions(sessions.info(session)?.agent) : undefined),
    delivered: (session, runs) => delegation.delivered(session, runs),
  }, options);
  const worktrees = createWorktrees({ system, clone: policy.cloneCheckouts });
  const target = createTarget({
    storage: sessionStorage, system, harnesses, workspaces: workspaces.list, defaults, catalog, sessions, cloneCheckouts: policy.cloneCheckouts, worktrees,
    ready: Promise.all([sessions.ready, workspaces.loaded]).then(() => {}),
    actions: {
      createSession: (workspace) => actions.createSession(workspace),
      setAgent: (session, agent) => actions.setAgent(session, agent),
      selectModel: (session, selection) => actions.selectModel(session, selection),
      setPermissionMode: (session, mode) => actions.setPermissionMode(session, mode),
      send: (session, text, files, origin) => actions.send(session, text, files, origin),
      removeSession: (session) => actions.removeSession(session),
    },
  });
  const delegation = createDelegation({
    self: { id, name }, hosts: () => links?.hosts() ?? [], local: () => host, ledger, policy, results: resultFiles(system, id), isDelegated: target.isDelegated, poll: links?.poll, quiet: links?.quiet, backoff: links?.backoff, startWait: links?.startWait,
    onTaskFinished: async (task) => {
      // Its outcome is the parent's: a child on this machine has nothing more to run, so its agent process closes now (a prompt to it starts it again).
      if (task.machine.id === id && task.remote) sessions.release(task.remote.session);
      const path = task.remote?.checkout?.path;
      if (!path) return;
      const info = await worktrees.info(path);
      if (!info) return;
      const dirty = info.state === "dirty" || info.state === "kept" || (info.commits ?? 0) > 0 || (info.uncommitted ?? 0) > 0;
      if (dirty) {
        await worktrees.keep(path, "task finished with changes", info.summary ?? "has changes");
        return;
      }
      if (policy.autoRemoveClean() && info.state === "clean") {
        await worktrees.remove(path).catch(() => {});
      }
    },
    bridge: {
      workspaceOf: (session) => sessions.info(session)?.workspace,
      access(session) {
        const info = sessions.info(session);
        return info ? accessOfMode(permissionModesIn(harnesses[info.agent].harness, info.nativeOptions), info.permissionMode) : "read-only";
      },
      callerOf(session) {
        const info = sessions.info(session);
        return info && { agent: info.agent, model: info.model };
      },
      workspaceIdentity: (workspace) => workspaceIdentity(system, workspace),
      report: sessions.reportRun,
      ended: sessions.delegatedEnded,
      acknowledge: sessions.acknowledge,
    },
  });
  // Tasks the last launch left running are followed again, and agents are told of outcomes they have not had.
  const ready = Promise.all([sessions.ready, workspaces.loaded, ledger.loaded, policy.loaded]).then(async () => {
    // Startup orphan sweep (only Koi-root markers). Grace period avoids racing a just-created checkout.
    await worktrees.sweep({ ownerGone: (session) => !sessions.info(session), autoRemoveClean: policy.autoRemoveClean() }).catch(() => {});
    if (links) delegation.resume();
    await archive.applyRule();
  });
  void ready.catch(() => {});
  const prompts = createPrompts(sessions, sessionStorage?.queue, (id) => {
    const session = sessions.info(id);
    return !!session && harnesses[session.agent].harness.interrupts === true;
  });
  const update = <T>(id: string, change: () => T | Promise<T>) => sessions.withSession(id, async () => {
    const value = await change();
    await sessions.flush(id);
    return value;
  });
  async function checkSession(id: string) {
    await sessions.ready;
    if (!sessions.info(id)) throw new Error(`No session ${id}`);
  }
  const shells = terminals(system.spawnShell, keptTerminals(id));
  const archive = createArchive({ storage, sessions, shells, worktrees });
  // A session's change wakes the list it is in only when that list holds other sessions or another order.
  const live = computed(() => sessions.list().filter((session) => session.archived === undefined), { equals: sameItems });
  const archived = computed(() => sessions.list().filter((session) => session.archived !== undefined).sort((a, b) => (b.archived ?? 0) - (a.archived ?? 0)), { equals: sameItems });
  // A turn ended: a system that does not watch files reads its workspace again.
  sessions.onEnd((id) => {
    const session = sessions.info(id);
    if (session) system.filesChanged(session.workspace);
  });

  const actions: Pick<Host, keyof Actions> = {
    folders: (path, hidden) => folders(sandbox, path, hidden),
    async addWorkspace(path) {
      await workspaces.loaded;
      workspaces.add(path);
    },
    async removeWorkspace(path) {
      await workspaces.loaded;
      workspaces.remove(path);
      system.closeFiles(path);
    },
    async createSession(workspace) {
      await Promise.all([defaults.loaded, sessions.ready]);
      const id = sessions.create(workspace);
      try {
        await sessions.flush(id);
      } catch (error) {
        await sessions.remove(id).catch(() => {});
        throw error;
      }
      return id;
    },
    async createScratchSession() {
      const path = scratchPath(home);
      await system.makeFolder(path);
      return actions.createSession(path);
    },
    async setAgent(id, agent) {
      await update(id, () => sessions.select(id, agent));
    },
    async removeSession(id) {
      delegation.forget(id);
      target.forget(id);
      await sessions.remove(id);
      prompts.forget(id);
      // Auto cleanup any owned isolated checkout (safe/no-op if missing).
      void worktrees.sweep({ graceMs: 0, ownerGone: (session) => session === id, autoRemoveClean: policy.autoRemoveClean() }).catch(() => {});
    },
    archiveSession: archive.archive,
    unarchiveSession: archive.unarchive,
    async removeWorktree(path, opts) {
      // Never remove a checkout a live session uses.
      const inUse = sessions.list().some((s) => s.archived === undefined && s.workspace === path);
      if (inUse) return { removed: false, reason: "A live session is using this checkout" };
      return await worktrees.remove(path, opts);
    },
    send: (id, text, files, origin) => update(id, () => prompts.send(id, text, files, origin)),
    regenerate: (id) => update(id, () => prompts.regenerate(id)),
    queue: (id, text, files) => sessions.withSession(id, () => prompts.queue(id, text, files)),
    async editQueued(id, prompt, text) {
      await prompts.edit(id, prompt, text);
    },
    async moveQueued(id, prompt, index) {
      await prompts.move(id, prompt, index);
    },
    unqueue: (id, prompt, now) => now ? sessions.withSession(id, () => prompts.take(id, prompt, now)) : prompts.take(id, prompt),
    interrupt: (id, message) => update(id, () => prompts.interrupt(id, message)),
    approve: (id, approvalId, answer) => sessions.approve(id, approvalId, typeof answer === "boolean" ? (answer ? "allow" : "deny") : answer),
    answerQuestion: sessions.answerQuestion,
    stop: prompts.stop,
    compact: (id) => sessions.withSession(id, () => sessions.compact(id)),
    models: catalog.models,
    async setModel(id, model) {
      await update(id, () => sessions.select(id, undefined, model));
    },
    async selectModel(id, { agent, model, confirmed }) {
      await update(id, () => sessions.select(id, agent, model, confirmed));
    },
    async harnessOptions(agent, selection) {
      if (selection?.session) {
        await checkSession(selection.session);
        const session = sessions.info(selection.session);
        if (!session || session.agent !== agent || session.workspace !== selection.workspace || session.model !== selection.model) {
          throw new Error("The session's model or workspace changed.");
        }
        return sessions.sessionOptions(session);
      }
      const options = await catalog.options(agent, selection?.workspace, selection?.model);
      if (!selection) return options;
      await defaults.loaded;
      const configured = defaults.of(selection.workspace).agents[agent]?.options;
      return options.map((option) => withNativeValue(option, configured?.[option.id]));
    },
    async setHarnessOption(id, key, value) {
      await update(id, () => sessions.setHarnessOption(id, key, value));
    },
    async setEffort(id, effort) {
      await update(id, () => sessions.setEffort(id, effort));
    },
    async setPermissionMode(id, mode) {
      await update(id, () => sessions.setPermissionMode(id, mode));
    },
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
      const discovered = await Promise.all(Object.entries(change.agents ?? {}).flatMap(([key, patch]) => {
        if (!isAgent(key) || !patch?.options) return [];
        const harness = harnesses[key].harness;
        if (!harness.discoverOptions || Object.keys(patch.options).every((id) => harness.options?.some((option) => option.id === id))) return [];
        return [actions.harnessOptions(key).then((options) => [key, options] as const)];
      }));
      defaults.change(change, Object.fromEntries(discovered));
    },
    health: catalog.health,
    readFile: (path) => readFileContent(sandbox, path),
    changes: (workspace, signal) => workspaceChanges(system, workspace, signal),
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
    startTask: target.startTask,
    taskProfile: target.taskProfile,
  };

  const host = {
    ...actions,
    scopedHarnessOptions: true as const,
    id,
    name,
    home,
    workspaces: workspaces.list,
    sessions: live,
    archived,
    /** "Archive idle sessions after N days" for this machine; changed here, never over the network. */
    autoArchive: archive.autoArchive,
    ready,
    chat: sessions.chat,
    retainChat: sessions.retainChat,
    prefetchChat: (id: string) => void sessions.prefetch(id).catch(() => {}),
    warmChats: sessions.warmChats,
    warmBytes: sessions.warmBytes,
    rest: sessions.rest,
    historyBefore: sessions.historyBefore,
    history: sessions.history,
    async prompts(id: string, before?: number): Promise<PromptPage> {
      await checkSession(id);
      return sessionStorage ? sessionStorage.prompts(id, before) : { rows: [] };
    },
    async promptIndex(id: string): Promise<PromptEntry[]> {
      await checkSession(id);
      return sessionStorage ? sessionStorage.promptIndex(id) : [];
    },
    async prompt(id: string, message: string) {
      await checkSession(id);
      return sessionStorage?.prompt(id, message);
    },
    usage: sessionStorage && (async (id: string) => {
      await checkSession(id);
      await sessions.flush(id);
      return sessionStorage.usage(id);
    }),
    usageOverview: sessionStorage && ((filter) => sessionStorage.usageOverview(filter)),
    search: sessionStorage && ((query: string, options?: SearchOptions) => sessionStorage.search(query, options)),
    steps: sessionStorage && (async (id: string, message: string, ordinal: number, run: string) => {
      await checkSession(id);
      return sessionStorage.steps(id, message, ordinal, run);
    }),
    body: sessionStorage && (async (id: string, message: string, part: number) => {
      await checkSession(id);
      return sessionStorage.body(id, message, part);
    }),
    /** Which machines this host's agents may delegate to (`policy`), and how much a task may do there; changed here, never over the network. */
    delegation: { policy: policy.policy, access: policy.access, setAccess: policy.setAccess, cloneCheckouts: policy.cloneCheckouts, setCloneCheckouts: policy.setCloneCheckouts, autoRemoveClean: policy.autoRemoveClean, setAutoRemoveClean: policy.setAutoRemoveClean, isDelegated: target.isDelegated, delegatedBy: target.delegatedBy, /** Stops following tasks (their children go on): the host is going away. */ close: delegation.close },
    /** Isolated worktree checkouts made for delegated tasks. */
    worktrees: {
      list: () => worktrees.list(),
      info: (path: string) => worktrees.info(path),
      remove: (path: string, opts?: { discard?: boolean }) => worktrees.remove(path, opts),
      sweep: () => worktrees.sweep({ ownerGone: (session) => !sessions.info(session), autoRemoveClean: policy.autoRemoveClean() }),
    },
    terminalOutput: shells.subscribe,
    /** As `terminalOutput` from offset `from`; `end` is where the output ends now. */
    followTerminal: (id: string, listener: (event: TerminalEvent) => void, from?: number) => ({ stop: shells.subscribe(id, listener, from), end: shells.end(id) }),
    resume: sessions.resume,
    observe: events.observe,
    /** The app is quitting: every agent process closes. */
    closeAgents: sessions.closeAll,
  } satisfies Host & Record<string, unknown>;
  restWhenAway(host);
  return host;
}

export type LocalHost = ReturnType<typeof createHost>;
