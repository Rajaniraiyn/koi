// One machine's agents: its workspaces (folders) and their sessions, each an
// AI SDK chat over a harness. Clients, here or on another device, use `Host`.
import type { ChatStatus } from "ai";
import type { AgentMessage } from "./messages";
import { mkdir, readdir } from "fs/promises";
import { type Accessor, signal, Storage } from "nsh";
import { homedir } from "os";
import {
  type ApprovalDecision,
  createClaudeCode,
  createCodex,
  createNshSandbox,
  type Harness,
  type HarnessModel,
  type Health,
  type PermissionMode,
  type SlashCommand,
} from "../harness";
import { type FileEntry, type FileMatch, findFiles, listFiles } from "../native/find";
import { type Pty, spawnShell } from "../native/pty";
import { Chat, type ChatView } from "./chat-state";
import { type Changes, type FileContent, readFileContent, workspaceChanges } from "./files";
import { type TerminalEvent, terminals } from "./terminals";
import { harnessTransport } from "./transport";

/** The agents a host runs; each harness serves every session of its kind. */
export const agents = {
  "claude-code": { label: "Claude Code", harness: createClaudeCode() },
  codex: { label: "Codex", harness: createCodex() },
};
export type Agent = keyof typeof agents;
export const agentIds = ["claude-code", "codex"] as const satisfies Agent[];
export type { ApprovalDecision, FileEntry, FileMatch, Health, HarnessModel, PermissionMode, SlashCommand };
export type { ChangedFile, Changes, FileContent } from "./files";
export type { TerminalEvent } from "./terminals";

/** `agent`'s own permission modes (Claude Code's, or Codex's approval presets), for a picker. */
export const permissionModesOf = (agent: Agent): readonly PermissionMode[] => agents[agent].harness.permissionModes;

export type SessionInfo = {
  id: string;
  workspace: string;
  agent: Agent;
  /** The agent's own title once it names the session, else the first prompt's first line, cut to `titleLength` (`titleOf`). */
  title: string;
  status: ChatStatus;
  waiting: boolean;
  /** The model its turns use; none: the agent's default. */
  model?: string;
  /** How much the agent may do without asking: the id of one of its own `permissionModesOf(agent)`. */
  permissionMode: string;
  /** When it last changed: created, sent to, or its status moved (ms since the epoch). */
  updated: number;
  /** The prompts waiting for the running turn to end, in order: the first goes as the next turn (`queue`). */
  queue: QueuedPrompt[];
};

/**
 * A prompt queued while a turn ran: it goes as a turn of its own once that turn ends, unless the user stopped it or it
 * failed (the queue then waits for a Send now, or the next prompt's turn to end). The host keeps the queue, so it goes
 * on with no device connected, and every device shows it.
 */
export type QueuedPrompt = {
  id: string;
  text: string;
  /** How many images go with it (the host keeps them). */
  images: number;
  /** Why it waits though the user asked to steer: the agent reads no messages mid-turn. */
  note?: string;
};

/** What a workspace's new sessions start with: the agent last used there, and for each agent the model and permission mode last used there. */
export type WorkspaceDefaults = {
  agent: Agent;
  /** Per agent: its model (none: the agent's own default) and its permission mode (an id of `permissionModesOf(agent)`). */
  agents: Record<Agent, { model?: string; permissionMode: string }>;
};

/** A change to a machine's defaults (`setDefaults`): an agent (null: the last used), and per agent a model (null: the agent's own default) or a permission mode. */
export type DefaultsChange = { agent?: Agent | null; agents?: Partial<Record<Agent, { model?: string | null; permissionMode?: string }>> };

/** An image sent with a prompt: its bytes in base64 and their media type. */
export type ImageAttachment = { mediaType: string; data: string; name?: string };
/** What one prompt carries at most: Claude's and Codex's image types, a few images, each under Claude's 5 MB. */
export const imageLimits = { count: 4, bytes: 5_000_000, types: ["image/jpeg", "image/png", "image/gif", "image/webp"] };

/** The longest title a first prompt gives a session. */
export const titleLength = 60;

/**
 * A prompt's first line as plain text: Markdown links and images as their text, code spans, emphasis and strikethrough
 * without their marks, a heading's, quote's or list item's marker dropped. Words with `_` or `*` inside stay as typed.
 */
export function plainLine(text: string) {
  return text
    .trim()
    .split("\n", 1)[0]
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, "$1")
    .replace(/(`+)(.+?)\1/g, "$2")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[\s(])([*_])(?=\S)(.+?)(?<=\S)\2(?=$|[\s).,:;!?])/g, "$1$3")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
    .trim();
}

/** A first prompt as a session's title: its first line as plain text (`plainLine`), cut at a word within `titleLength` characters, with "…". */
export function titleOf(prompt: string) {
  const line = plainLine(prompt);
  if (line.length <= titleLength) return line;
  const room = line.slice(0, titleLength - 1);
  const word = room.lastIndexOf(" ");
  return `${(word > 0 ? room.slice(0, word) : room).trimEnd()}…`;
}

/** Where sessions without a workspace run: a folder of its own in the machine's home. */
export const scratchPath = (home: string) => `${home}/.koi/scratch`;

/** Whether the chat waits on a tool approval. */
const waitingIn = (messages: AgentMessage[]) =>
  messages.at(-1)?.parts.some((part) => "state" in part && part.state === "approval-requested") ?? false;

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

/** What a host's observers hear: its lists changed, or a turn started in a session. */
export type HostEvent = { type: "lists" } | { type: "turn"; session: string };

/** `system.spawnShell`: how the host starts its terminals' shells (tests give their own). */
export function createHost(name: string, harnesses: Record<Agent, { harness: Harness }> = agents, system: { spawnShell(cwd: string, cols: number, rows: number): Promise<Pty> } = { spawnShell }) {
  const home = homedir();
  // One sandbox for the machine: Codex's app-server, started once, serves every workspace.
  const sandboxSession = createNshSandbox({ workDir: home });
  const workspaces = signal<string[]>([]);
  const sessions = signal<SessionInfo[]>([]);
  const observers = new Set<(event: HostEvent) => void>();
  const tell = (event: HostEvent) => observers.forEach((observer) => observer(event));
  const listsChanged = () => tell({ type: "lists" });
  const chats = new Map<string, { chat: Chat; transport: ReturnType<typeof harnessTransport> }>();
  const shells = terminals(system.spawnShell);
  Storage.getItem("workspaces").then((saved) => saved && workspaces.set(JSON.parse(saved)));
  const saveWorkspaces = (next: string[]) => (workspaces.set(next), listsChanged(), Storage.setItem("workspaces", JSON.stringify(next)));
  const setInfo = (id: string, change: Partial<SessionInfo>) => {
    sessions.update((list) => list.map((info) => (info.id === id ? { ...info, ...change } : info)));
    listsChanged();
  };
  /** What the last launch learned (`models`, `health`), kept in Storage under `key`: shown while this launch asks again. */
  const recall = <T>(key: string) => Storage.getItem(key).then((saved): T | undefined => (saved ? JSON.parse(saved) : undefined), () => undefined);
  /** Per agent, this launch's models: asked once (again after a failure), `answered` once they came. */
  const modelLists = new Map<Agent, { listed: Promise<HarnessModel[]>; answered: boolean }>();
  const commandLists = new Map<string, Promise<SlashCommand[]>>();
  /** Each session's queue, with the images its prompts carry. */
  const queues = new Map<string, { id: string; text: string; images: ImageAttachment[]; note?: string }[]>();
  /** The sessions whose last turn was stopped or failed: their queue waits for the user. */
  const held = new Set<string>();
  /** The agent the last session anywhere used: a new workspace's first. */
  let lastAgent: Agent = "claude-code";
  /** Per workspace, what its sessions last used (`WorkspaceDefaults`, as saved). */
  type Used = { agent?: Agent; agents?: Partial<Record<Agent, { model?: string; permissionMode?: string }>> };
  let used: Record<string, Used> = {};
  /** The machine's own defaults, set in Settings: what a workspace that remembers nothing starts with. */
  let chosen: Used = {};
  const loaded = Promise.all([
    Storage.getItem("agent").then((saved) => (lastAgent = agentIds.find((id) => id === saved) ?? lastAgent)),
    Storage.getItem("workspace-defaults").then((saved) => saved && (used = JSON.parse(saved))),
    Storage.getItem("defaults").then((saved) => saved && (chosen = JSON.parse(saved))),
  ]).catch(() => {});
  const modesOf = (agent: Agent) => harnesses[agent].harness.permissionModes;
  /** `mode` if `agent` has it, else the agent's own default. */
  const modeFor = (agent: Agent, mode?: string) => {
    const modes = modesOf(agent);
    return (modes.find((each) => each.id === mode) ?? modes.find((each) => each.isDefault) ?? modes[0])?.id ?? "";
  };
  const defaultsOf = (workspace?: string): WorkspaceDefaults => {
    const saved = (workspace && used[workspace]) || {};
    const agent = agentIds.find((id) => id === (saved.agent ?? chosen.agent)) ?? lastAgent;
    const each = (id: Agent) => {
      const own = saved.agents?.[id];
      return { model: own ? own.model : chosen.agents?.[id]?.model, permissionMode: modeFor(id, own?.permissionMode ?? chosen.agents?.[id]?.permissionMode) };
    };
    return { agent, agents: { "claude-code": each("claude-code"), codex: each("codex") } };
  };
  /** The session's agent, model and mode become its workspace's defaults. */
  const remember = (id: string) => {
    const session = info(id);
    if (!session) return;
    const saved = used[session.workspace] ?? {};
    used = { ...used, [session.workspace]: { agent: session.agent, agents: { ...saved.agents, [session.agent]: { model: session.model, permissionMode: session.permissionMode } } } };
    lastAgent = session.agent;
    void Storage.setItem("agent", session.agent);
    void Storage.setItem("workspace-defaults", JSON.stringify(used));
  };
  /** This launch's last health check, `answered` once it came. */
  let checked: { health: Promise<Record<Agent, Health>>; answered: boolean } | undefined;
  const info = (id: string) => sessions().find((session) => session.id === id);
  const open = (id: string) => {
    const entry = chats.get(id);
    if (!entry) throw new Error(`No session ${id}`);
    return entry;
  };

  /** The session's chat over its agent's harness, which reports its status and approvals to the list. */
  function startChat(id: string, workspace: string, agent: Agent) {
    const transport = harnessTransport(harnesses[agent].harness, { sandboxSession, sessionWorkDir: workspace }, {
      settings: () => ({ model: info(id)?.model, permissionMode: info(id)?.permissionMode }),
      // The agent's own title, when it names the session, replaces the first prompt's.
      onTitle: (title) => setInfo(id, { title: plainLine(title) || title }),
      onTurn: () => tell({ type: "turn", session: id }),
    });
    const chat: Chat = new Chat(id, transport, () => {
      const session = info(id);
      if (!session) return;
      if (chat.status !== session.status) {
        setInfo(id, { status: chat.status, updated: Date.now() });
        // A turn ended: the queue's next prompt goes (after the SDK's write), unless it failed or was stopped.
        if (busy(session.status) && !busy(chat.status)) {
          if (chat.status === "error") held.add(id);
          setTimeout(() => !held.has(id) && drain(id));
        }
      }
      const waiting = waitingIn(chat.messages);
      if (waiting !== session.waiting) setInfo(id, { waiting });
    });
    chats.set(id, { chat, transport });
  }

  /** Starts a turn of `text` and `images`, stamped by the host's clock. */
  function begin(id: string, text: string, images: ImageAttachment[]) {
    const { chat } = open(id);
    held.delete(id);
    setInfo(id, chat.messages.length ? { updated: Date.now() } : { title: titleOf(text) || "Image", updated: Date.now() });
    remember(id);
    // The host stamps when the turn started: every view (here or a mirror, opened whenever) counts from it.
    // Given as parts, the message starts its turn at once: a prompt right after it steers that turn.
    const files = images.map(({ mediaType, data, name }) => ({ type: "file" as const, mediaType, url: `data:${mediaType};base64,${data}`, filename: name }));
    void chat.sendMessage({ parts: [...files, ...(text ? [{ type: "text" as const, text }] : [])], metadata: { createdAt: Date.now() } });
  }

  const queueOf = (id: string) => queues.get(id) ?? [];
  /** Replaces the session's queue, and lists it (without its images). */
  function setQueue(id: string, next: ReturnType<typeof queueOf>) {
    queues.set(id, next);
    setInfo(id, { queue: next.map(({ id, text, images, note }) => ({ id, text, images: images.length, note })) });
  }
  /** Sends the queue's first prompt as a turn, when none runs. */
  function drain(id: string) {
    const entry = chats.get(id);
    const [next, ...rest] = queueOf(id);
    if (!entry || !next || busy(entry.chat.status)) return;
    setQueue(id, rest);
    begin(id, next.text, next.images);
  }
  /** Adds a prompt to the session's queue, which goes now if no turn runs. */
  function enqueue(id: string, text: string, images: ImageAttachment[], note?: string) {
    setQueue(id, [...queueOf(id), { id: newId(), text, images, note }]);
    setInfo(id, { updated: Date.now() });
    drain(id);
  }
  const queued = (id: string, prompt: string) => {
    const found = queueOf(id).find((each) => each.id === prompt);
    if (!found) throw new Error("That prompt is no longer queued");
    return found;
  };

  const actions: Actions = {
    async folders(path, hidden = false) {
      const entries = await readdir(path, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory() && (hidden || !entry.name.startsWith("."))).map((entry) => entry.name).sort();
    },
    async addWorkspace(path) {
      if (!workspaces().includes(path)) await saveWorkspaces([path, ...workspaces()]);
    },
    async removeWorkspace(path) {
      await saveWorkspaces(workspaces().filter((workspace) => workspace !== path));
    },
    async createSession(workspace) {
      const id = newId();
      await loaded;
      const { agent, agents: chosen } = defaultsOf(workspace);
      startChat(id, workspace, agent);
      const { model, permissionMode } = chosen[agent];
      sessions.update((list) => [{ id, workspace, agent, model, title: "New session", status: "ready", waiting: false, permissionMode, updated: Date.now(), queue: [] }, ...list]);
      listsChanged();
      return id;
    },
    async createScratchSession() {
      const path = scratchPath(home);
      await mkdir(path, { recursive: true });
      return actions.createSession(path);
    },
    async setAgent(id, agent) {
      const session = info(id);
      if (!session || session.agent === agent) return;
      if (open(id).chat.messages.length) throw new Error("A session keeps its agent once it has started");
      open(id).transport.close();
      startChat(id, session.workspace, agent);
      const { model, permissionMode } = defaultsOf(session.workspace).agents[agent];
      setInfo(id, { agent, model, permissionMode });
      remember(id);
    },
    async removeSession(id) {
      const entry = chats.get(id);
      chats.delete(id);
      queues.delete(id);
      held.delete(id);
      entry?.transport.close();
      sessions.update((list) => list.filter((info) => info.id !== id));
      listsChanged();
    },
    async send(id, text, images = []) {
      const { transport } = open(id);
      checkImages(images);
      if (!transport.running()) return begin(id, text, images);
      if (images.length) throw new Error("Images go with a new prompt: queue them, or send them once the agent finishes");
      if (await transport.steer(text)) return setInfo(id, { updated: Date.now() });
      // Still running: its agent reads nothing mid-turn. Ended meanwhile: the prompt is the next turn's.
      const agent = info(id)?.agent;
      enqueue(id, text, [], transport.running() && agent ? `${agents[agent].label} reads no messages mid-turn: this goes once it finishes` : undefined);
    },
    async queue(id, text, images = []) {
      open(id);
      checkImages(images);
      if (text.trim() || images.length) enqueue(id, text, images);
    },
    async editQueued(id, prompt, text) {
      queued(id, prompt);
      setQueue(id, queueOf(id).map((each) => (each.id === prompt ? { ...each, text } : each)));
    },
    async moveQueued(id, prompt, index) {
      const moving = queued(id, prompt);
      const rest = queueOf(id).filter((each) => each !== moving);
      const at = Math.max(0, Math.min(rest.length, index));
      setQueue(id, [...rest.slice(0, at), moving, ...rest.slice(at)]);
    },
    async unqueue(id, prompt, send = false) {
      const taken = queued(id, prompt);
      if (send && taken.images.length && open(id).transport.running()) throw new Error("Images go with a new prompt: this one waits for the agent to finish");
      setQueue(id, queueOf(id).filter((each) => each !== taken));
      if (send) await actions.send(id, taken.text, taken.images);
    },
    async approve(id, approvalId, answer) {
      await open(id).transport.approve(approvalId, answer === true ? "allow" : answer === false ? "deny" : answer);
    },
    async stop(id) {
      // Stopped, the queue waits: the user may not want what was queued behind it any more.
      held.add(id);
      await open(id).chat.stop();
    },
    models(agent, fresh) {
      let asked = modelLists.get(agent);
      if (!asked) {
        const asking = { listed: harnesses[agent].harness.models(sandboxSession), answered: false };
        modelLists.set(agent, (asked = asking));
        asking.listed.then(
          (models) => ((asking.answered = true), void Storage.setItem(`models:${agent}`, JSON.stringify(models))),
          () => modelLists.delete(agent), // ask again next time
        );
      }
      const { listed, answered } = asked;
      return fresh || answered ? listed : recall<HarnessModel[]>(`models:${agent}`).then((saved) => saved ?? listed);
    },
    async setModel(id, model) {
      setInfo(id, { model: model ?? undefined });
      remember(id);
    },
    async setPermissionMode(id, mode) {
      const session = info(id);
      if (!session) throw new Error(`No session ${id}`);
      if (!modesOf(session.agent).some((known) => known.id === mode)) throw new Error(`${agents[session.agent].label} has no ${mode} mode`);
      setInfo(id, { permissionMode: mode });
      remember(id);
      await open(id).transport.setPermissionMode(mode);
    },
    async workspaceDefaults(workspace) {
      await loaded;
      return defaultsOf(workspace);
    },
    async defaults() {
      await loaded;
      return { ...defaultsOf(), lastUsed: !chosen.agent };
    },
    async setDefaults(change) {
      await loaded;
      const agents = { ...chosen.agents };
      for (const id of agentIds) {
        const next = change.agents?.[id];
        if (!next) continue;
        const was = agents[id] ?? {};
        agents[id] = {
          model: next.model === undefined ? was.model : (next.model ?? undefined),
          permissionMode: next.permissionMode && modesOf(id).some((mode) => mode.id === next.permissionMode) ? next.permissionMode : was.permissionMode,
        };
      }
      chosen = { agent: change.agent === undefined ? chosen.agent : (change.agent ?? undefined), agents };
      await Storage.setItem("defaults", JSON.stringify(chosen));
    },
    health(refresh, fresh) {
      if (refresh || !checked) {
        const asking = (agent: Agent) =>
          harnesses[agent].harness.health(sandboxSession).catch((error): Health => ({ installed: false, message: error instanceof Error ? error.message : String(error) }));
        const check = { health: Promise.all([asking("claude-code"), asking("codex")]).then(([claude, codex]) => ({ "claude-code": claude, codex })), answered: false };
        check.health.then((health) => ((check.answered = true), void Storage.setItem("health", JSON.stringify(health))));
        checked = check;
      }
      const { health, answered } = checked;
      return refresh || fresh || answered ? health : recall<Record<Agent, Health>>("health").then((saved) => saved ?? health);
    },
    readFile: readFileContent,
    changes: workspaceChanges,
    openTerminal: (workspace, cols, rows) => shells.open(workspace, cols, rows),
    async writeTerminal(id, data) {
      shells.write(id, data);
    },
    async resizeTerminal(id, cols, rows) {
      shells.resize(id, cols, rows);
    },
    async closeTerminal(id) {
      shells.close(id);
    },
    findFiles: (workspace, query, limit) => findFiles(workspace, query, limit),
    listFiles,
    slashCommands(agent, workspace) {
      const key = `${agent}\n${workspace}`;
      const listed = commandLists.get(key) ?? harnesses[agent].harness.commands(sandboxSession, workspace);
      commandLists.set(key, listed);
      listed.catch(() => commandLists.delete(key)); // ask again next time
      return listed;
    },
  };

  return {
    ...actions,
    name,
    home,
    workspaces,
    sessions,
    chat: (id: string): ChatView => open(id).chat,
    terminalOutput: (id: string, listener: (event: TerminalEvent) => void) => shells.subscribe(id, listener),
    /** As `terminalOutput`, from `from` (what a mirror already has), and where the output ends now: what a mirror resumes a terminal from. */
    followTerminal: (id: string, listener: (event: TerminalEvent) => void, from?: number) => ({ stop: shells.subscribe(id, listener, from), end: shells.end(id) }),
    /** The session's messages, and its running turn's chunks from its start (then live; none when no turn runs): what a mirror resumes from. */
    resume(id: string) {
      const { chat, transport } = open(id);
      return { messages: chat.messages, stream: transport.replay() };
    },
    /** Calls `observer` after the workspaces or sessions change, and when a turn starts; returns the unsubscribe. */
    observe(observer: (event: HostEvent) => void) {
      observers.add(observer);
      return () => void observers.delete(observer);
    },
  } satisfies Host & Record<string, unknown>;
}

export type LocalHost = ReturnType<typeof createHost>;

/** Whether a chat's turn runs. */
const busy = (status: ChatStatus) => status === "submitted" || status === "streaming";

/** A fresh id for a session or a queued prompt. */
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Refuses images over `imageLimits`, here and from devices: a prompt's payload stays sane over the network. */
function checkImages(images: ImageAttachment[]) {
  if (images.length > imageLimits.count) throw new Error(`A prompt takes at most ${imageLimits.count} images`);
  for (const image of images) {
    if (!imageLimits.types.includes(image.mediaType)) throw new Error(`Agents read no ${image.mediaType} images`);
    if (image.data.length * 0.75 > imageLimits.bytes) throw new Error(`${image.name ?? "An image"} is over 5 MB`);
  }
}
