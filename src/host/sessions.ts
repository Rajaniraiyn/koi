// The session registry: each session an AI SDK chat over its agent's harness, and the list clients read.
import { generateId, type ChatStatus } from "ai";
import { signal } from "nsh";
import type { System } from "./system";
import { type Agent, agents, isAgent, type RegisteredHarnesses } from "./agents";
import { effortSchema, optionSchema, type Effort, type HarnessOptions, type NativeOption, type OptionValue } from "../harness/settings";
import { Chat, type ChatView } from "./chat-state";
import type { Defaults } from "./defaults";
import type { Events } from "./events";
import { type Attachment, attachmentParts, inlineImage, sessionAttachments } from "./attachments";
import type { AgentMessage } from "./messages";
import { plainLine, titleOf } from "./title";
import { harnessTransport } from "./transport";
import type { ApprovalDecision } from "../harness";

export type SessionInfo = {
  id: string;
  workspace: string;
  agent: Agent;
  /** The agent's own title once it names the session, else the first prompt's first line (`titleOf`). */
  title: string;
  status: ChatStatus;
  waiting: boolean;
  /** The model its turns use; none: the agent's default. */
  model?: string;
  effort?: Effort;
  nativeOptions?: NativeOption[];
  /** How much the agent may do without asking: the id of one of its own `permissionModesOf(agent)`. */
  permissionMode: string;
  /** Ms since the epoch: created, sent to, or its status moved. */
  updated: number;
  /** Prompts waiting for the running turn to end; the first goes next. */
  queue: QueuedPrompt[];
};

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
  messages.at(-1)?.parts.some((part) => "state" in part && part.state === "approval-requested") ?? false;

/** Whether a turn is in flight: sent and not yet over. */
export const busy = (status: ChatStatus) => status === "submitted" || status === "streaming";

export type ConfirmedSelection = { agent: Agent; model: string | null };

export function createSessions(harnesses: RegisteredHarnesses, system: System, events: Events, defaults: Pick<Defaults, "of" | "remember">) {
  const { sandbox } = system;
  const list = signal<SessionInfo[]>([]);
  const chats = new Map<string, { chat: Chat; transport: ReturnType<typeof harnessTransport> }>();
  const overrides = new Map<string, HarnessOptions>();
  const ends = new Set<(id: string, status: ChatStatus) => void>();
  const info = (id: string) => list().find((session) => session.id === id);
  const open = (id: string) => {
    const entry = chats.get(id);
    if (!entry) throw new Error(`No session ${id}`);
    return entry;
  };
  const set = (id: string, change: Partial<SessionInfo>) => {
    list.update((all) => all.map((session) => (session.id === id ? { ...session, ...change } : session)));
    events.tell({ type: "lists" });
  };
  const remember = (id: string) => {
    const session = info(id);
    if (session) defaults.remember(session);
  };

  function start(id: string, workspace: string, agent: Agent) {
    const transport = harnessTransport(harnesses[agent].harness, { sandboxSession: sandbox, sessionWorkDir: workspace }, {
      attachments: sessionAttachments(system),
      settings: () => {
        const session = info(id);
        if (!session) return {};
        return {
          harnessId: session.agent, model: session.model, permissionMode: session.permissionMode, effort: session.effort,
          options: { ...defaults.of().agents[session.agent].options, ...overrides.get(id) },
        };
      },
      onOptions: (nativeOptions) => {
        if (JSON.stringify(info(id)?.nativeOptions) !== JSON.stringify(nativeOptions)) set(id, { nativeOptions });
      },
      onTitle: (title) => set(id, { title: plainLine(title) || title }),
      onTurn: () => events.tell({ type: "turn", session: id }),
    });
    const chat: Chat = new Chat(id, transport, () => {
      const session = info(id);
      if (!session) return;
      if (chat.status !== session.status) {
        set(id, { status: chat.status, updated: Date.now() });
        if (busy(session.status) && !busy(chat.status)) ends.forEach((listener) => listener(id, chat.status));
      }
      const waiting = waitingIn(chat.messages);
      if (waiting !== session.waiting) set(id, { waiting });
    });
    chats.set(id, { chat, transport });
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
    }
    set(id, { agent, model: next, nativeOptions: undefined, permissionMode: switching ? target.permissionMode : session.permissionMode });
    remember(id);
  }

  return {
    list,
    info,
    set,
    /** Calls `listener` when a turn ends (finished, failed or stopped) with its status. */
    onEnd(listener: (id: string, status: ChatStatus) => void) {
      ends.add(listener);
    },
    create(workspace: string) {
      const id = generateId();
      const { agent, agents, effort } = defaults.of(workspace);
      start(id, workspace, agent);
      const { model, permissionMode } = agents[agent];
      list.update((all) => [{ id, workspace, agent, model, effort, title: "New session", status: "ready", waiting: false, permissionMode, updated: Date.now(), queue: [] }, ...all]);
      events.tell({ type: "lists" });
      return id;
    },
    remove(id: string) {
      chats.get(id)?.transport.close();
      chats.delete(id);
      overrides.delete(id);
      list.update((all) => all.filter((session) => session.id !== id));
      events.tell({ type: "lists" });
    },
    select,
    setHarnessOption(id: string, key: string, value: OptionValue) {
      const session = info(id);
      const field = session?.nativeOptions?.find((option) => option.id === key);
      if (!session || !field) throw new Error("The harness no longer offers this option.");
      const next = optionSchema(field).parse(value);
      overrides.set(id, { ...overrides.get(id), [key]: next });
      // Runtime snapshots replace these values once the next turn starts.
      const nativeOptions = session.nativeOptions?.map((option) => option.id !== key ? option
        : option.kind === "switch" && typeof next === "boolean" ? { ...option, value: next }
        : option.kind === "choice" && typeof next === "string" ? { ...option, value: next } : option);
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
      if (!harnesses[session.agent].harness.permissionModes.some((known) => known.id === mode)) throw new Error(`${agents[session.agent].label} has no ${mode} mode`);
      set(id, { permissionMode: mode });
      remember(id);
      await open(id).transport.setPermissionMode(mode);
    },
    /** Starts a turn, stamped by the host's clock so every view counts from the same time. */
    begin(id: string, text: string, files: Attachment[]) {
      const { chat } = open(id);
      const now = Date.now();
      set(id, chat.messages.length ? { updated: now } : { title: titleOf(text) || (files.every((file) => inlineImage(file.mediaType)) ? "Image" : files[0]?.name || "Attachment"), updated: now });
      remember(id);
      // Given as parts, the message starts its turn at once, so a prompt right after it steers that turn.
      void chat.sendMessage({ parts: [...attachmentParts(files), ...(text ? [{ type: "text" as const, text }] : [])], metadata: { createdAt: now } });
    },
    /** Retry: resubmits the last user message by id (stamped now), dropping its reply. */
    regenerate(id: string) {
      const { chat } = open(id);
      const prompt = chat.messages.findLast((message) => message.role === "user");
      if (!prompt) throw new Error("There is no prompt to retry");
      const now = Date.now();
      set(id, { updated: now });
      void chat.sendMessage({ messageId: prompt.id, parts: prompt.parts, metadata: { ...prompt.metadata, createdAt: now } });
    },
    /** Whether a turn is live: steerable, its approvals answerable. */
    running: (id: string) => open(id).transport.running(),
    busy: (id: string) => busy(open(id).chat.status),
    /** Adds `text` to the running turn; false when it cannot take it. */
    async steer(id: string, text: string) {
      const steered = await open(id).transport.steer(text);
      if (steered) set(id, { updated: Date.now() });
      return steered;
    },
    stop: (id: string) => open(id).chat.stop(),
    approve: (id: string, approvalId: string, decision: ApprovalDecision) => open(id).transport.approve(approvalId, decision),
    chat: (id: string): ChatView => open(id).chat,
    /** The messages, the running turn's chunks from its start, and why the last turn failed, for a mirror to resume from. */
    resume(id: string) {
      const { chat, transport } = open(id);
      return { messages: chat.messages, stream: transport.replay(), error: chat.error?.message };
    },
  };
}
export type Sessions = ReturnType<typeof createSessions>;
