// The session registry: each session an AI SDK chat over its agent's harness, and the list clients read.
import { generateId, type ChatStatus } from "ai";
import { batch, signal, untracked } from "nsh";
import type { System } from "./system";
import { type Agent, agents, isAgent, type RegisteredHarnesses } from "./agents";
import { compatibleEffort, effortSchema, isModelNativeOption, optionSchema, withNativeValue, type Effort, type HarnessOptions, type NativeOption, type OptionValue } from "../harness/settings";
import { busy } from "./busy";
import { Chat, type ChatView } from "./chat-state";
import type { Defaults } from "./defaults";
import type { Events } from "./events";
import { type Attachment, attachmentParts, inlineImage, sessionAttachments } from "./attachments";
import { type AgentChunk, type AgentMessage, type AgentPart, holderOf, type Origin } from "./messages";
import { type ContextUse, finishedContext, type PromptCache } from "./context";
import type { EndedRun } from "./chunks";
import { permissionModesIn } from "../harness/access";
import type { Subagent } from "../harness/subagent";
import type { ToolSet } from "ai";
import { plainLine, titleOf } from "./title";
import { harnessTransport } from "./transport";
import type { ApprovalDecision } from "../harness";
import type { QuestionReply } from "../harness/question";
import type { createCatalog } from "./catalog";
import type { HistoryPage, NativeResume, SessionDigest, SessionStorage } from "./session-store";
import { budgetsFor } from "../lib/budgets";

export type SessionInfo = {
  id: string;
  workspace: string;
  agent: Agent;
  /** The agent's own title once it names the session, else the first prompt's first line (`titleOf`). */
  title: string;
  status: ChatStatus;
  waiting: boolean;
  /** A subagent run goes on in the background, whether or not a turn runs: told apart from `status`, which is the turn's. */
  background?: boolean;
  /** Allows session actions to check for a transcript without loading it. */
  hasMessages?: boolean;
  /** When its provider stops caching the prompt, set by the last turn that said (`HarnessContext.promptCache`): none where unknown. */
  cache?: PromptCache;
  /** How full its context is after the last turn that said (`HarnessContext.window`): none where unknown. */
  context?: ContextUse;
  /** The model its turns use; none: the agent's default. */
  model?: string;
  effort?: Effort;
  nativeOptions?: NativeOption[];
  /** How much the agent may do without asking: the id of one of its own `permissionModesOf(agent)`. */
  permissionMode: string;
  /** Ms since the epoch: created, sent to, or its status moved. */
  updated: number;
  /** Prompts waiting for the running turn to end; the first goes next. A mirror holds them only for the chats it follows (else empty): `queuedOf` counts them anywhere. */
  queue: QueuedPrompt[];
  /** How many prompts wait, where `queue` is not held (a mirror's unfollowed session); a host's own sessions leave it out. */
  queued?: number;
  /** Ms since the epoch it was archived at: out of the sidebar, its transcript compressed until it is unarchived. */
  archived?: number;
  /** What a list shows of the transcript (its length, prompts, last lines, pending asks), written by the store with each save: none until a session's first. */
  digest?: SessionDigest;
};

/** What the wire lists of a session: everything but the queue, whose prompts ride the follow of the chat that shows them. */
export type SessionSummary = Omit<SessionInfo, "queue">;
/** The most characters of the digest's last prompt and reply a summary carries: a row's subtitle, not a transcript. */
export const summaryLine = 80;
const clipped = (line: string) => (line.length > summaryLine ? `${line.slice(0, summaryLine - 1)}…` : line);
export const summaryOf = ({ queue, digest, ...rest }: SessionInfo): SessionSummary => ({
  ...rest,
  ...(digest ? { digest: { ...digest, lastPrompt: clipped(digest.lastPrompt), lastReply: clipped(digest.lastReply) } } : {}),
  queued: queue.length,
});
export const queuedOf = (session: Pick<SessionInfo, "queue" | "queued">) => session.queued ?? session.queue.length;

/** A prompt queued while a turn ran; the host keeps it, so it goes on with no device connected. */
export type QueuedPrompt = {
  id: string;
  text: string;
  /** How many files go with it, under the original images field on the wire. */
  images: number;
  /** Why it waits though the user asked to steer. */
  note?: string;
};

const waitingIn = (messages: AgentMessage[]) =>
  messages.at(-1)?.parts.some((part) => ("state" in part && part.state === "approval-requested") || (part.type === "data-question" && part.data.status === "pending")) ?? false;

/** Whether a turn is in flight: sent and not yet over. */
export { busy };

export type ConfirmedSelection = { agent: Agent; model: string | null };

type Entry = {
  chat: Chat;
  transport: ReturnType<typeof harnessTransport>;
  start: number;
  before: ReturnType<typeof signal<number | undefined>>;
  saved: AgentMessage[];
  descriptor?: SessionInfo;
  savedError?: string;
  savedResume?: NativeResume;
  savedOverrides?: HarnessOptions;
  writes: Promise<void>;
  /** The bytes each message of the chat takes as held (`SessionStorage.save`, `page`), by position; what is streaming now counts once it is saved. */
  sizes: number[];
  timer?: ReturnType<typeof setTimeout>;
  loading?: Promise<void>;
  hydrated: boolean;
  evicting?: boolean;
};

const checkpointDelay = 350;
/** While a reply streams, each save serializes it whole again: it is saved this often, and once more as the turn ends. */
const streamingCheckpointDelay = 5000;
const recentMessages = 48;
/** The bytes, about, of the tail a mirror gets from `resume` before the pages `history` brings. */
const tailBytes = 160_000;

/**
 * What a process that stopped left running can no longer finish: a tool that was running or waiting on an approval has
 * no agent to return its result to, text and reasoning stream no further, an agent's question has no agent waiting for
 * it, and subagent runs lost their agent (nothing resumes them yet), so all end as the host's stopping. `ended`: the
 * session runs no turn now, so a running tool in this message is one the stop cut off (while a turn runs, the store's
 * checkpoint of its reply is still being written and stands as it is).
 */
function settleInterrupted(message: AgentMessage, ended = true): AgentMessage {
  const approving = (part: AgentPart) => "state" in part && (part.state === "approval-requested" || part.state === "approval-responded");
  const cutOff = (part: AgentPart) => ended && "state" in part && (part.state === "input-streaming" || part.state === "input-available" || part.state === "streaming");
  const asking = (part: AgentPart) => part.type === "data-question" && part.data.status === "pending";
  // A delegated run goes on elsewhere, followed by the host: a restart does not end it.
  const lost = (part: AgentPart) => part.type === "data-subagent" && part.data.status === "running" && part.data.origin !== "delegated";
  const stale = message.parts.some((part) => (part.type === "data-subagent" ? lost(part) : approving(part) || cutOff(part) || asking(part)));
  if (!stale) return message;
  return { ...message, parts: message.parts.map((part): AgentPart => {
    if (part.type === "data-question") return part.data.status === "pending" ? { ...part, data: { ...part.data, status: "cancelled" as const } } : part;
    if (part.type === "data-subagent") return lost(part) ? { ...part, data: { ...part.data, status: "stopped" as const, error: "Host restarted" } } : part;
    if (part.type === "text" || part.type === "reasoning") return part.state === "streaming" ? { ...part, state: "done" } : part;
    if (!approving(part) && !cutOff(part)) return part;
    if (!("toolCallId" in part)) return part;
    const { approval: _approval, ...tool } = part as typeof part & { approval?: unknown };
    return { ...tool, state: "output-error", errorText: "The host stopped before this tool finished." } as AgentPart;
  }) };
}

/** Ms a reply's patch waits at most before mirrors are told; patches that come meanwhile are one. */
const patchDelay = 150;

/** The host tools a session's agent gets, and what happens when a wake prompt carries delegated outcomes to it. */
export type HostTools = { tools(session: string, workspace: string): ToolSet; instructions(session: string): string | undefined; delivered(session: string, runs: string[]): void };

/** How many chats a host keeps loaded after their last view left, by default (`SessionsOptions.warm`). */
export const defaultWarmChats = budgetsFor({ remote: false }).warmChats;
/** The bytes the warm chats may hold together by default (`SessionsOptions.heldBytes`). */
export const defaultHeldBytes = budgetsFor({ remote: false }).heldBytes;
export type SessionsOptions = { warm?: number; heldBytes?: number; /** What stays while the app is out of sight (`rest`); never more than `warm` and `heldBytes`. */ away?: { warm: number; heldBytes: number } };

export function createSessions(harnesses: RegisteredHarnesses, system: System, events: Events, defaults: Pick<Defaults, "of" | "remember">, storage: SessionStorage | undefined, catalog: Pick<ReturnType<typeof createCatalog>, "authentication" | "knownModel" | "options">, hostTools: HostTools, options: SessionsOptions = {}) {
  const warmLimit = options.warm ?? defaultWarmChats;
  const heldLimit = options.heldBytes ?? defaultHeldBytes;
  /**
   * The chats nobody views now, least recently left first: the last `warmLimit` stay loaded, so a switch back (or one a
   * hover or a key press prefetched) finds its transcript in memory instead of reading the store. A chat past the bound is
   * unloaded (`evict`, which never takes one that is read, running or has background work).
   */
  const warm: string[] = [];
  const cool = (id: string) => {
    const at = warm.indexOf(id);
    if (at >= 0) warm.splice(at, 1);
  };
  /** The bytes the warm chats hold: the oldest are let go while they pass `heldLimit`, as they are while they pass `warmLimit`. */
  const heldBytes = () => warm.reduce((total, id) => total + (chats.get(id)?.sizes.reduce((sum, size) => sum + size, 0) ?? 0), 0);
  /** Whether the app is out of sight (`rest`): the warm chats are kept to `options.away`, not to the source's usual budget. */
  let away = false;
  const awayLimit = options.away ?? { warm: budgetsFor({ remote: false }).away.warmChats, heldBytes: budgetsFor({ remote: false }).away.heldBytes };
  const trimWarm = (keep?: string) => {
    const chats = away ? Math.min(warmLimit, awayLimit.warm) : warmLimit;
    const bytes = away ? Math.min(heldLimit, awayLimit.heldBytes) : heldLimit;
    while (warm.length > chats || (warm.length > 0 && heldBytes() > bytes)) void evict(warm.shift() ?? keep ?? "");
  };
  const warmUp = (id: string) => {
    cool(id);
    if (!managed.has(id)) return;
    warm.push(id);
    trimWarm(id);
  };
  const { sandbox } = system;
  const list = signal<SessionInfo[]>([]);
  const chats = new Map<string, Entry>();
  const runtimes = new Map<string, Entry["transport"]>();
  const readers = new Map<string, number>();
  const managed = new Set<string>();
  const overrides = new Map<string, HarnessOptions>();
  const optionEdits = new Map<string, Map<string, number>>();
  let optionRevision = 0;
  const restored = new Map<string, string | undefined>();
  const resumes = new Map<string, NativeResume>();
  const removing = new Set<string>();
  const ends = new Set<(id: string, status: ChatStatus) => void>();
  /** Who waits for a session's turn to settle or the session to go (`settled`), by session. */
  const settlers = new Map<string, Set<() => void>>();
  /** Wakes everyone waiting on session `id`'s turn (or on every session's, with none): it has ended, or the session or the host is gone. */
  function settle(id?: string) {
    for (const key of id === undefined ? [...settlers.keys()] : [id]) {
      const waiting = settlers.get(key);
      settlers.delete(key);
      waiting?.forEach((wake) => wake());
    }
  }
  /** Resolves once session `id` is not in a turn, or is removed, archived or the host closes its agents: whichever comes first, and never later. */
  const settled = (id: string) => new Promise<void>((wake) => {
    const waiting = settlers.get(id) ?? new Set();
    waiting.add(wake);
    settlers.set(id, waiting);
  });
  /** Chunks for the replies that hold subagent runs (`Chat.patch`), by session, in the order they came. */
  const patches = new Map<string, { run: string; chunks: AgentChunk[] }[]>();
  const applying = new Set<string>();
  /** Sessions whose agent started a turn by itself, which the chat has not finished: mirrors that missed its stream are told once it has. */
  const unprompted = new Set<string>();
  /** The replies patched and not yet told to mirrors, by session. */
  const patched = new Map<string, { replies: Map<string, AgentMessage>; timer: ReturnType<typeof setTimeout> }>();
  const info = (id: string) => list().find((session) => session.id === id);
  const sessionOptions = async (session: SessionInfo) => {
    if (session.nativeOptions) return session.nativeOptions;
    const fields = await catalog.options(session.agent, session.workspace, session.model);
    const configured = defaults.of(session.workspace).agents[session.agent]?.options;
    const chosen = overrides.get(session.id);
    return fields.map((option) => withNativeValue(option, chosen?.[option.id] ?? configured?.[option.id]));
  };
  const set = (id: string, change: Partial<SessionInfo>) => {
    list.update((all) => all.map((session) => (session.id === id ? { ...session, ...change } : session)));
    events.tell({ type: "lists" });
    checkpoint(id);
  };
  const remember = (id: string) => {
    const session = info(id);
    if (session) defaults.remember(session);
  };

  const ready = storage ? Promise.all([storage.list(), storage.queue.list()]).then(([rows, queues]) => {
    for (const { info, resume, overrides: options, error } of rows) {
      if (resume) resumes.set(info.id, resume);
      if (options) overrides.set(info.id, options);
      restored.set(info.id, error);
    }
    list.set(rows.map(({ info }) => ({ ...info, queue: queues.get(info.id) ?? [] })));
    events.tell({ type: "lists" });
  }) : Promise.resolve();
  void ready.catch((error) => console.error("Could not load sessions:", error));

  /** Tells the agent's runtime a session was archived or unarchived where it keeps its own record (Codex's threads). */
  async function nativeArchive({ id, agent }: SessionInfo, archived: boolean) {
    const resume = resumes.get(id);
    if (!resume || resume.harnessId !== harnesses[agent].harness.harnessId) return;
    await harnesses[agent].harness.archive?.(sandbox, resume.data, archived).catch((error) => console.error("Could not archive the agent's own record:", error));
  }

  // A view reading its chat follows the chat, not every session's row: the row is looked up untracked.
  function open(id: string): Entry {
    const session = untracked(() => info(id));
    if (!session) throw new Error(`No session ${id}`);
    if (session.archived !== undefined) throw new Error("That session is archived: unarchive it first");
    return chats.get(id) ?? start(id, session.workspace, session.agent);
  }

  function load(id: string, entry: Entry) {
    if (entry.hydrated || !storage) return Promise.resolve();
    return entry.loading ??= storage.page(id).then(({ start, messages, sizes, before }) => {
      const error = restored.get(id);
      const shown = messages.map((message) => settleInterrupted(message));
      entry.start = start;
      entry.saved = shown;
      entry.sizes = sizes;
      // The page and where the store's earlier messages start reach the views as one change.
      batch(() => {
        entry.chat.restore(shown, error ? new Error(error) : undefined);
        entry.before.set(before);
      });
      entry.hydrated = true;
      restored.delete(id);
    }).finally(() => { entry.loading = undefined; });
  }

  async function prepare(id: string) {
    await ready;
    if (removing.has(id)) throw new Error(`Session ${id} is being removed`);
    await load(id, open(id));
  }

  async function evict(id: string) {
    const entry = chats.get(id);
    if (warm.includes(id)) return;
    if (!storage || !managed.has(id) || readers.has(id) || !entry || entry.evicting || busy(entry.chat.status) || entry.transport.running() || entry.transport.background() || removing.has(id)) return;
    entry.evicting = true;
    try {
      await entry.loading;
      if (entry.hydrated) await flush(id);
      if (readers.has(id) || chats.get(id) !== entry || busy(entry.chat.status) || entry.transport.running() || entry.transport.background() || removing.has(id)) return;
      if (entry.hydrated && (entry.chat.messages !== entry.saved || entry.timer !== undefined)) return;
      // Retain the native runtime's continuation and cache while freeing the SDK chat and transcript.
      entry.transport.releaseTurn();
      if (entry.hydrated || !restored.has(id)) restored.set(id, entry.chat.error?.message);
      chats.delete(id);
    } catch (error) {
      console.error("Could not unload session history:", error);
    } finally {
      entry.evicting = false;
    }
  }

  function pin(id: string) {
    cool(id);
    readers.set(id, (readers.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (readers.get(id) ?? 1) - 1;
      if (remaining > 0) readers.set(id, remaining);
      else {
        readers.delete(id);
        warmUp(id);
      }
    };
  }

  async function withSession<T>(id: string, action: () => T | Promise<T>) {
    const release = pin(id);
    try {
      await prepare(id);
      return await action();
    } finally {
      release();
    }
  }

  /** Only the changed suffix is serialized. A retry can replace the prompt and truncate its old reply atomically. */
  function flush(id: string): Promise<void> {
    const entry = chats.get(id);
    if (!storage || !entry?.hydrated || removing.has(id)) return Promise.resolve();
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.writes = entry.writes.catch(() => {}).then(async () => {
      const session = info(id);
      if (!session || removing.has(id)) return;
      const messages = entry.chat.messages;
      const resume = resumes.get(id);
      const options = overrides.get(id);
      const error = entry.chat.error?.message;
      if (messages === entry.saved && session === entry.descriptor && resume === entry.savedResume && options === entry.savedOverrides && error === entry.savedError) return;
      // The SDK edits a trailing reply or truncates to the last user prompt on retry; a patch edits the reply that holds its run.
      let first = 0;
      while (first < Math.min(messages.length, entry.saved.length) && messages[first] === entry.saved[first]) first++;
      const truncateFrom = messages.length < entry.saved.length ? entry.start + messages.length : undefined;
      const { digest, sizes } = await storage.save(session, resume, options, error, messages.slice(first), entry.start + first, truncateFrom);
      entry.sizes = [...entry.sizes.slice(0, first), ...sizes];
      entry.saved = messages;
      entry.descriptor = session;
      entry.savedResume = resume;
      entry.savedOverrides = options;
      entry.savedError = error;
      learn(id, session, entry, digest);
    });
    return entry.writes;
  }

  /**
   * Puts the digest a save answered in the session's row, so lists read the transcript's length and last lines from it. The
   * row is not saved for it (the store wrote it), and a change made while the save ran stays a change to save.
   */
  function learn(id: string, saved: SessionInfo, entry: Entry, digest: SessionDigest) {
    const now = info(id);
    if (!now || removing.has(id) || JSON.stringify(now.digest) === JSON.stringify(digest)) return;
    const next = { ...now, digest };
    list.update((all) => all.map((session) => (session.id === id ? next : session)));
    if (now === saved) entry.descriptor = next;
    events.tell({ type: "lists" });
  }

  function checkpoint(id: string) {
    const entry = chats.get(id);
    if (!storage || !entry?.hydrated || removing.has(id) || entry.timer !== undefined) return;
    const delay = busy(entry.chat.status) ? streamingCheckpointDelay : checkpointDelay;
    entry.timer = setTimeout(() => void flush(id).then(() => evict(id)).catch((error) => console.error("Could not save session:", error)), delay);
  }

  function runtimeFor(id: string, workspace: string, agent: Agent) {
    const existing = runtimes.get(id);
    if (existing) return existing;
    const transport = harnessTransport(harnesses[agent].harness, { sandboxSession: sandbox, sessionWorkDir: workspace, resumeFrom: resumes.get(id) }, {
      id,
      tools: () => hostTools.tools(id, workspace),
      instructions: () => hostTools.instructions(id),
      onDelivered: (runs) => hostTools.delivered(id, runs),
      attachments: sessionAttachments(system),
      settings: () => {
        const session = info(id);
        if (!session) return {};
        return {
          harnessId: session.agent, model: session.model, permissionMode: session.permissionMode,
          effort: compatibleEffort(session.effort, catalog.knownModel(session.agent, session.model)?.effortLevels),
          options: { ...defaults.of().agents[session.agent].options, ...overrides.get(id) },
          optionRevision,
        };
      },
      idle: () => {
        const entry = chats.get(id);
        return !(entry && busy(entry.chat.status)) && !info(id)?.queue.length;
      },
      onOptions: (observed, { requestedModel, nativeModel, optionRevision: requestedRevision }) => {
        const session = info(id);
        if (!session || session.model !== requestedModel || (session.model && nativeModel && session.model !== nativeModel)) return;
        const chosen = overrides.get(id);
        const edits = optionEdits.get(id);
        // A startup snapshot has not seen the session's choices. Once a prompt is sent, protect only edits made since it took its settings.
        const nativeOptions = chosen ? observed.map((option) =>
          requestedRevision === undefined || (edits?.get(option.id) ?? 0) > requestedRevision
            ? withNativeValue(option, chosen[option.id]) : option) : observed;
        if (JSON.stringify(session.nativeOptions) !== JSON.stringify(nativeOptions)) {
          // A mode id of the harness's fixed list that the agent's own modes lack (a new session's) reads as the mode the agent is in.
          const modes = permissionModesIn(harnesses[session.agent].harness, nativeOptions);
          set(id, { nativeOptions, ...(modes.some((mode) => mode.id === session.permissionMode) ? {} : { permissionMode: modes.find((mode) => mode.isDefault)?.id ?? session.permissionMode }) });
        } 
      },
      onTitle: (title) => set(id, { title: plainLine(title) || title }),
      onTurn: () => events.tell({ type: "turn", session: id }),
      // The chat follows a turn its agent started by itself, which may have been unloaded meanwhile.
      onUnprompted: () => {
        unprompted.add(id);
        void withSession(id, () => open(id).chat.resumeStream()).catch((error) => console.error("Could not follow the agent's own turn:", error));
      },
      onRun: (run, chunks) => {
        patches.set(id, [...(patches.get(id) ?? []), { run, chunks }]);
        void drain(id);
      },
      onBackground: (background) => set(id, { background }),
      onAuthentication: (failure) => {
        const session = info(id);
        if (session) catalog.authentication(session.agent, failure);
      },
      beforeSend: storage && (() => flush(id)),
      olderHistory: storage && (async function* (signal) {
        // Start strictly before the resident transcript, independently of any pages loaded by a view.
        let before = chats.get(id)?.before();
        while (before !== undefined) {
          signal.throwIfAborted();
          const page = await storage.page(id, before);
          signal.throwIfAborted();
          yield page.messages.map((message) => settleInterrupted(message));
          before = page.before;
        }
      }),
      onResumeState: storage && ((state) => { resumes.set(id, state); checkpoint(id); }),
    }, restored.has(id));
    runtimes.set(id, transport);
    return transport;
  }

  /**
   * Patches the replies that hold runs which outlived their turns, in order. A reply a turn still streams waits: the
   * stream's own copy would overwrite the patch, so it goes on once that turn is through with the reply.
   */
  async function drain(id: string) {
    if (applying.has(id)) return;
    applying.add(id);
    try {
      for (let next = patches.get(id)?.[0]; next; next = patches.get(id)?.[0]) {
        if (removing.has(id) || !info(id)) return void patches.delete(id);
        await prepare(id);
        const { chat } = open(id);
        const holder = holderOf(chat.messages, next.run);
        if (holder && busy(chat.status) && holder.id === chat.messages.at(-1)?.id) return;
        patches.get(id)?.shift();
        const reply = holder && await chat.patch(next.run, next.chunks);
        if (reply) announce(id, reply);
      }
    } catch (error) {
      console.error("Could not patch a background run into its reply:", error);
      patches.delete(id);
    } finally {
      applying.delete(id);
    }
  }

  /** Tells mirrors of a patched reply, the latest of a burst. */
  function announce(id: string, reply: AgentMessage) {
    const waiting = patched.get(id) ?? { replies: new Map<string, AgentMessage>(), timer: setTimeout(() => {
      patched.delete(id);
      waiting.replies.forEach((message) => events.tell({ type: "message", session: id, message }));
    }, patchDelay) };
    waiting.replies.set(reply.id, reply);
    patched.set(id, waiting);
  }

  function start(id: string, workspace: string, agent: Agent): Entry {
    const transport = runtimeFor(id, workspace, agent);
    const chat: Chat = new Chat(id, transport, () => {
      // Whoever waits on the turn is let go however the row stands (not hydrated, being removed): only the chat leaving busy matters.
      if (!busy(chat.status)) settle(id);
      const session = info(id);
      if (!session || !entry.hydrated || removing.has(id)) return;
      // One change of the row (one list, one "lists" to the paired devices) however many of its fields moved.
      const change: Partial<SessionInfo> = {};
      if (session.hasMessages === false && chat.messages.length) change.hasMessages = true;
      const finished = chat.status !== session.status && busy(session.status) && !busy(chat.status);
      if (chat.status !== session.status) Object.assign(change, { status: chat.status, updated: Date.now() }, finished && finishedContext(harnesses[session.agent].harness, chat.messages.at(-1)));
      const waiting = waitingIn(chat.messages);
      if (waiting !== session.waiting) change.waiting = waiting;
      if (Object.keys(change).length) set(id, change);
      if (finished) {
        transport.releaseTurn();
        ends.forEach((listener) => listener(id, chat.status));
        if (unprompted.delete(id)) events.tell({ type: "turn", session: id });
        void flush(id).then(() => evict(id)).catch((error) => console.error("Could not save the finished turn:", error));
      }
      if (patches.get(id)?.length) void drain(id);
      checkpoint(id);
    });
    const entry: Entry = { chat, transport, start: 0, before: signal<number>(), saved: [], sizes: [], writes: Promise.resolve(), hydrated: !restored.has(id) };
    chats.set(id, entry);
    return entry;
  }

  function select(id: string, agent?: Agent, model?: string | null, confirmed?: ConfirmedSelection) {
    const session = info(id);
    if (!session) throw new Error(`No session ${id}`);
    agent ??= session.agent;
    if (!isAgent(agent)) throw new Error("Unknown harness");
    const switching = agent !== session.agent;
    const target = defaults.of(session.workspace).agents[agent];
    const next = model === undefined ? (switching ? target.model : session.model) : model ?? undefined;
    if (!switching && next === session.model) return;
    const { chat, transport } = open(id);
    const started = chat.messages.length > 0;
    if (started && (confirmed?.agent !== session.agent || confirmed.model !== (session.model ?? null))) {
      throw new Error("Confirm the model or harness change for the current session selection.");
    }
    if (switching && (busy(chat.status) || session.queue.length)) throw new Error("Wait for the running turn and queued prompts to finish before switching harnesses.");
    if (switching) {
      transport.changeHarness(harnesses[agent].harness, started);
      overrides.delete(id);
      optionEdits.delete(id);
      resumes.delete(id);
    } else if (next !== session.model) {
      const kept = overrides.get(id);
      const fields = session.nativeOptions ?? [];
      if (kept) {
        const retained = { ...kept };
        for (const field of fields) {
          if (isModelNativeOption(field)) delete retained[field.id];
        }
        overrides.set(id, retained);
      }
    }
    // Another model or harness reads the prompt anew: the cache is not its.
    set(id, { agent, model: next, cache: undefined, context: undefined, nativeOptions: undefined, permissionMode: switching ? target.permissionMode : session.permissionMode });
    remember(id);
  }

  function outgoing(id: string, text: string, files: Attachment[], message?: string, origin?: Origin) {
    const now = Date.now();
    const chat = open(id).chat;
    const title = chat.messages.length ? undefined : titleOf(text) || (files.every((file) => inlineImage(file.mediaType)) ? "Image" : files[0]?.name || "Attachment");
    const metadata = origin ? { createdAt: now, origin } : { createdAt: now };
    const parts = [...attachmentParts(files), ...(text ? [{ type: "text" as const, text }] : [])];
    return { now, title, message: { id: message ?? generateId(), role: "user" as const, parts, metadata } };
  }

  function launch(id: string, { now, title, message }: ReturnType<typeof outgoing>) {
    const { chat } = open(id);
    set(id, title ? { title, updated: now } : { updated: now });
    remember(id);
    // The SDK appends the supplied message id before opening its transport.
    void chat.sendMessage(message);
  }

  return {
    list,
    info,
    set,
    ready,
    prepare,
    withSession,
    retainChat(id: string) {
      if (!storage) return () => {};
      managed.add(id);
      return pin(id);
    },
    flush,
    /**
     * Loads the newest page of session `id` ahead of its view (a hover, a focused row, the next session of a key press),
     * and keeps it among the warm chats: nothing else is read, and a session that is gone or archived is ignored.
     */
    async prefetch(id: string) {
      if (!storage) return;
      await ready;
      const session = info(id);
      if (!session || session.archived !== undefined || session.hasMessages === false || removing.has(id)) return;
      managed.add(id);
      await load(id, open(id)).catch(() => {});
      if (!readers.has(id) && chats.has(id)) warmUp(id);
    },
    /** The chats kept loaded with no view, least recent first. */
    warmChats: () => [...warm],
    /** The bytes the warm chats hold now (as they were last saved). */
    warmBytes: heldBytes,
    /**
     * The app is out of sight (`away`) or shown again. Out of sight, the warm chats are cut to the away budget, the one last left
     * staying, and the others are unloaded: one that is read, runs or has background work never is (`evict`). Shown, the usual
     * budget applies again; what went is read from the store when it is next opened (a few ms on this machine).
     */
    rest(gone: boolean) {
      away = gone;
      trimWarm();
    },
    /** Calls `listener` when a turn ends (finished, failed or stopped) with its status. */
    onEnd(listener: (id: string, status: ChatStatus) => void) {
      ends.add(listener);
    },
    create(workspace: string) {
      const id = generateId();
      const { agent, agents, effort } = defaults.of(workspace);
      start(id, workspace, agent);
      const { model, permissionMode } = agents[agent];
      list.update((all) => [{ id, workspace, agent, model, effort, title: "New session", status: "ready", waiting: false, hasMessages: false, permissionMode, updated: Date.now(), queue: [] }, ...all]);
      events.tell({ type: "lists" });
      return id;
    },
    /** Closes the agent process of session `id` if nothing needs it (a delegated child whose outcome its parent has): the next prompt starts it again. */
    release: (id: string) => runtimes.get(id)?.releaseNow(),
    /** Closes every agent process (the app is quitting): each session resumes from its agent's own continuation when it next runs. */
    closeAll() {
      runtimes.forEach((transport) => transport.close());
      settle();
    },
    async remove(id: string) {
      await ready;
      if (removing.has(id)) return;
      const entry = chats.get(id);
      removing.add(id);
      try {
        clearTimeout(entry?.timer);
        if (entry) entry.timer = undefined;
        await entry?.writes.catch(() => {});
        await storage?.remove(id);
        runtimes.get(id)?.close();
        runtimes.delete(id);
        patches.delete(id);
        clearTimeout(patched.get(id)?.timer);
        patched.delete(id);
        chats.delete(id);
        managed.delete(id);
        restored.delete(id);
        resumes.delete(id);
        overrides.delete(id);
        optionEdits.delete(id);
        list.update((all) => all.filter((session) => session.id !== id));
        events.tell({ type: "lists" });
      } finally {
        removing.delete(id);
        settle(id);
      }
    },
    /**
     * Archives an idle session: its agent process closes, its chat leaves memory, and its transcript with `extra` (what
     * the host keeps beside it) is compressed into one blob (kept as it is where the host keeps no sessions).
     */
    async archive(id: string, extra: string) {
      await ready;
      const session = info(id);
      if (!session) throw new Error(`No session ${id}`);
      if (session.archived !== undefined) return;
      const entry = chats.get(id);
      if (busy(session.status) || session.background || entry?.transport.running()) throw new Error("Stop the session's turn before archiving it");
      if (entry) await flush(id);
      const archived = { ...session, archived: Date.now() };
      await storage?.archive(archived, resumes.get(id), overrides.get(id), extra);
      // Read from the database again once unarchived.
      if (storage) restored.set(id, undefined);
      void nativeArchive(session, true);
      clearTimeout(entry?.timer);
      runtimes.get(id)?.close();
      runtimes.delete(id);
      chats.delete(id);
      managed.delete(id);
      patches.delete(id);
      settle(id);
      list.update((all) => all.map((each) => (each.id === id ? archived : each)));
      events.tell({ type: "lists" });
    },
    /** Restores an archived session exactly as it was; answers the `extra` it was archived with. */
    async unarchive(id: string) {
      await ready;
      const session = info(id);
      if (!session) throw new Error(`No session ${id}`);
      if (session.archived === undefined) return "";
      const { archived: _archived, ...live } = session;
      const extra = (await storage?.unarchive(live, resumes.get(id), overrides.get(id))) ?? "";
      void nativeArchive(session, false);
      list.update((all) => all.map((each) => (each.id === id ? live : each)));
      events.tell({ type: "lists" });
      return extra;
    },
    /** Writes a delegated run's record into the reply that holds it (or the turn's, while it runs). */
    reportRun: (id: string, run: string, record: Subagent) => withSession(id, async () => open(id).transport.reportRun({ type: "koi-subagent", toolCallId: run, ...record })),
    /** A delegated task ended: wakes the session's agent to it. */
    delegatedEnded: (id: string, run: EndedRun) => withSession(id, async () => open(id).transport.delegatedEnded(run)),
    /** The agent has a delegated task's outcome. */
    acknowledge: (id: string, run: string) => void runtimes.get(id)?.acknowledge(run),
    select,
    sessionOptions,
    async setHarnessOption(id: string, key: string, value: OptionValue) {
      const before = info(id);
      if (!before) throw new Error("No session " + id);
      const discovered = await sessionOptions(before);
      const session = info(id);
      if (!session || session.agent !== before.agent || session.model !== before.model) throw new Error("The session's model changed.");
      const available = session.nativeOptions ?? discovered;
      const field = available.find((option) => option.id === key);
      if (!field) throw new Error("The harness no longer offers this option.");
      const next = optionSchema(field).parse(value);
      overrides.set(id, { ...overrides.get(id), [key]: next });
      let edits = optionEdits.get(id);
      if (!edits) optionEdits.set(id, edits = new Map());
      edits.set(key, ++optionRevision);
      const nativeOptions = available.map((option) => option.id === key ? withNativeValue(option, next) : option);
      set(id, { nativeOptions });
    },
    setEffort(id: string, value: Effort) {
      const session = info(id);
      if (!session) throw new Error(`No session ${id}`);
      if (!harnesses[session.agent].harness.supportsEffort) throw new Error("This harness has no reasoning effort control.");
      set(id, { effort: effortSchema.parse(value) });
      remember(id);
    },
    async setPermissionMode(id: string, mode: string) {
      const session = info(id);
      if (!session) throw new Error(`No session ${id}`);
      const harness = harnesses[session.agent].harness;
      // An agent's own modes are known once its options are (`permissionModesIn`).
      const modes = permissionModesIn(harness, harness.nativeModes ? await sessionOptions(session) : undefined);
      if (!modes.some((known) => known.id === mode)) throw new Error(`${agents[session.agent].label} has no ${mode} mode`);
      set(id, { permissionMode: mode });
      remember(id);
      await open(id).transport.setPermissionMode(mode);
    },
    /** Starts a turn, stamped by the host's clock so every view counts from the same time. */
    begin(id: string, text: string, files: Attachment[], message?: string, origin?: Origin) {
      launch(id, outgoing(id, text, files, message, origin));
    },
    /** Commit the outgoing prompt and remove the queue row before asking its harness to run. */
    async claimFollowUp(id: string, prompt: QueuedPrompt, files: Attachment[]) {
      const entry = open(id);
      const claimed = () => {
        const queue = info(id)?.queue ?? [];
        set(id, { queue: queue.filter((row) => row.id !== prompt.id) });
      };
      if (!storage) {
        claimed();
        launch(id, outgoing(id, prompt.text, files, prompt.id));
        return;
      }
      const turn = outgoing(id, prompt.text, files, prompt.id);
      const write = flush(id).then(async () => {
        const session = info(id);
        if (!session || removing.has(id) || busy(entry.chat.status) || entry.transport.running()) throw new Error("The session changed before the queued prompt could start.");
        const descriptor = { ...session, title: turn.title ?? session.title, hasMessages: true, status: "submitted" as const, updated: turn.now };
        await storage.queue.claim(descriptor, resumes.get(id), overrides.get(id), turn.message, entry.start + entry.chat.messages.length);
        entry.saved = [...entry.saved, turn.message];
        if (removing.has(id)) return;
        claimed();
        launch(id, turn);
      });
      entry.writes = write;
      await write;
    },
    /** Retry: resubmits the last user message by id (stamped now), dropping its reply. */
    async regenerate(id: string) {
      const entry = open(id);
      const { chat } = entry;
      let prompt = chat.messages.findLast((message) => message.role === "user");
      // A large reply can fill the first history page on its own.
      while (!prompt && storage && entry.before() !== undefined) {
        const older = await storage.page(id, entry.before());
        if (busy(chat.status) || removing.has(id) || !info(id)) throw new Error("The session changed while finding the last prompt");
        entry.start = older.start;
        const messages = older.messages.map((message) => settleInterrupted(message));
        entry.saved = [...messages, ...entry.saved];
        entry.sizes = [...older.sizes, ...entry.sizes];
        batch(() => {
          chat.messages = [...messages, ...chat.messages];
          entry.before.set(older.before);
        });
        prompt = older.messages.findLast((message) => message.role === "user");
      }
      if (!prompt) throw new Error("There is no prompt to retry");
      const now = Date.now();
      set(id, { updated: now });
      void chat.sendMessage({ messageId: prompt.id, parts: prompt.parts, metadata: { ...prompt.metadata, createdAt: now } });
    },
    /** Whether a turn is live: steerable, its approvals answerable. */
    running: (id: string) => open(id).transport.running(),
    busy: (id: string) => removing.has(id) || busy(open(id).chat.status),
    /** Adds `text` and `files` to the running turn; false when it cannot take them. */
    async steer(id: string, text: string, files: Attachment[], settled?: (delivered: boolean) => void) {
      const steered = await open(id).transport.steer(text, files, settled);
      if (steered) set(id, { updated: Date.now() });
      return steered;
    },
    stop: (id: string) => open(id).chat.stop(),
    /** The agent compacts its conversation (a harness that declares `context.compact`), now: while it is idle, with nothing queued. */
    async compact(id: string) {
      const session = info(id);
      if (!session) throw new Error(`No session ${id}`);
      const { chat, transport } = open(id);
      if (!harnesses[session.agent].harness.context?.compact) throw new Error(`${agents[session.agent].label} cannot compact on request.`);
      if (busy(chat.status) || transport.running() || session.queue.length) throw new Error("Wait for the agent to finish before compacting.");
      await transport.compact();
    },
    /** Whether the running turn's agent can read the steers it holds at once, the turn going on. */
    canDeliverNow: (id: string) => open(id).transport.canDeliverNow(),
    /** The running turn's agent reads the steers it holds now; false when it cannot. */
    deliverNow: (id: string) => open(id).transport.deliverNow(),
    /** Takes a steer the agent has not read back as the user's own prompt: its text and files, none when it is read, refused or gone. */
    claimSteer: (id: string, steer: string) => open(id).transport.claimSteer(steer),
    /**
     * The steer `steer` went as a prompt of its own: the reply that showed it waiting no longer does (mirrors are told),
     * and lets go of its files, which are that prompt's now.
     */
    markSteerSent(id: string, steer: string) {
      const { chat } = open(id);
      const holder = chat.messages.findLast((message) => message.parts.some((part) => part.type === "data-steer" && part.id === steer));
      const reply = holder && chat.replace({ ...holder, parts: holder.parts.map((part) => (part.type === "data-steer" && part.id === steer ? { ...part, data: { text: part.data.text, sent: true } } : part)) });
      if (reply) announce(id, reply);
    },
    /** Whether the running turn's agent has not read the steer `steer` yet. */
    holdsSteer: (id: string, steer: string) => open(id).transport.holdsSteer(steer),
    approve: (id: string, approvalId: string, decision: ApprovalDecision) => open(id).transport.approve(approvalId, decision),
    answerQuestion: (id: string, requestId: string, reply: QuestionReply) => open(id).transport.answerQuestion(requestId, reply),
    chat(id: string): ChatView {
      const entry = open(id);
      if (!entry.hydrated && !entry.loading && !entry.chat.error) void load(id, entry).catch((error) => entry.chat.restore([], new Error(String(error))));
      return entry.chat;
    },
    historyBefore: (id: string) => chats.get(id)?.before(),
    async history(id: string, before?: number): Promise<HistoryPage> {
      await ready;
      if (!info(id) || removing.has(id)) throw new Error(`No session ${id}`);
      if (!storage) return { messages: [] };
      const page = await storage.page(id, before);
      // A running turn's reply is checkpointed as it streams: its tools still run.
      const live = chats.get(id);
      const ended = !(live && (busy(live.chat.status) || live.transport.running()));
      return { messages: page.messages.map((message) => settleInterrupted(message, ended)), before: page.before, start: page.start, live: ended ? undefined : true };
    },
    /** The messages, the running turn's chunks from its start, and why the last turn failed, for a mirror to resume from. */
    async resume(id: string) {
      await prepare(id);
      let { chat, transport, saved, start, before } = open(id);
      // A turn's log closes before the chat has read its last chunks: with no stream left to replay, what the chat holds now would
      // be a reply short of its end that nothing completes, so the answer waits for the chat to take the whole turn in.
      if (!transport.running() && busy(chat.status)) {
        await settled(id);
        // The session may be gone or unloaded meanwhile: read it again (which throws for a removed one).
        await prepare(id);
        ({ chat, transport, saved, start, before } = open(id));
      }
      const counted = storage ? Math.min(Math.max(0, chat.messages.length - recentMessages), saved.length) : 0;
      // The tail a device paints first is bounded in bytes too, not only in messages: a phone's link carries a reply's
      // worth, and the pages before it follow by `history` as they are read. The last two messages always go.
      let offset = counted;
      if (storage) {
        let bytes = 0;
        offset = chat.messages.length;
        while (offset > counted && (chat.messages.length - offset < 2 || bytes < tailBytes)) bytes += JSON.stringify(chat.messages[--offset]).length;
        offset = Math.min(offset, saved.length);
      }
      return { messages: chat.messages.slice(offset), before: offset ? start + offset : before(), stream: transport.replay(), error: chat.error?.message };
    },
  };
}
export type Sessions = ReturnType<typeof createSessions>;
