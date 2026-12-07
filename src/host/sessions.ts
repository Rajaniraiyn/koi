// The session registry: each session an AI SDK chat over its agent's harness, and the list clients read.
import { generateId, type ChatStatus } from "ai";
import { signal } from "nsh";
import type { SandboxSession } from "../harness/sandbox";
import { type Agent, agents, type Harnesses } from "./agents";
import { Chat, type ChatView } from "./chat-state";
import type { Defaults } from "./defaults";
import type { Events } from "./events";
import { type ImageAttachment, imageParts } from "./images";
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
  /** How many images go with it. */
  images: number;
  /** Why it waits though the user asked to steer. */
  note?: string;
};

const waitingIn = (messages: AgentMessage[]) =>
  messages.at(-1)?.parts.some((part) => "state" in part && part.state === "approval-requested") ?? false;

/** Whether a turn is in flight: sent and not yet over. */
export const busy = (status: ChatStatus) => status === "submitted" || status === "streaming";

export function createSessions(harnesses: Harnesses, sandbox: SandboxSession, events: Events, defaults: Pick<Defaults, "of" | "remember">) {
  const list = signal<SessionInfo[]>([]);
  const chats = new Map<string, { chat: Chat; transport: ReturnType<typeof harnessTransport> }>();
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
      settings: () => ({ model: info(id)?.model, permissionMode: info(id)?.permissionMode }),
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
      const { agent, agents } = defaults.of(workspace);
      start(id, workspace, agent);
      const { model, permissionMode } = agents[agent];
      list.update((all) => [{ id, workspace, agent, model, title: "New session", status: "ready", waiting: false, permissionMode, updated: Date.now(), queue: [] }, ...all]);
      events.tell({ type: "lists" });
      return id;
    },
    remove(id: string) {
      chats.get(id)?.transport.close();
      chats.delete(id);
      list.update((all) => all.filter((session) => session.id !== id));
      events.tell({ type: "lists" });
    },
    /** Only until its first message. */
    setAgent(id: string, agent: Agent) {
      const session = info(id);
      if (!session || session.agent === agent) return;
      const { chat, transport } = open(id);
      if (chat.messages.length) throw new Error("A session keeps its agent once it has started");
      transport.close();
      start(id, session.workspace, agent);
      const { model, permissionMode } = defaults.of(session.workspace).agents[agent];
      set(id, { agent, model, permissionMode });
      remember(id);
    },
    setModel(id: string, model?: string) {
      set(id, { model });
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
    begin(id: string, text: string, images: ImageAttachment[]) {
      const { chat } = open(id);
      const now = Date.now();
      set(id, chat.messages.length ? { updated: now } : { title: titleOf(text) || "Image", updated: now });
      remember(id);
      // Given as parts, the message starts its turn at once, so a prompt right after it steers that turn.
      void chat.sendMessage({ parts: [...imageParts(images), ...(text ? [{ type: "text" as const, text }] : [])], metadata: { createdAt: now } });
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
