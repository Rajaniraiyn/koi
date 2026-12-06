// The session registry: a machine's sessions, each an AI SDK chat over its agent's harness, and the list of them that
// clients read. It starts and ends sessions, turns, approvals and choices (model, mode); what to do with a prompt that
// arrives mid-turn is `prompts.ts`'s.
import { generateId, type ChatStatus } from "ai";
import { signal } from "nsh";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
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

/** Whether the chat waits on a tool approval. */
const waitingIn = (messages: AgentMessage[]) =>
  messages.at(-1)?.parts.some((part) => "state" in part && part.state === "approval-requested") ?? false;

/** Whether a chat's turn runs. */
const busy = (status: ChatStatus) => status === "submitted" || status === "streaming";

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
  /** The session's agent, model and mode become its workspace's defaults. */
  const remember = (id: string) => {
    const session = info(id);
    if (session) defaults.remember(session);
  };

  /** The session's chat over its agent's harness, which reports its status and approvals to the list. */
  function start(id: string, workspace: string, agent: Agent) {
    const transport = harnessTransport(harnesses[agent].harness, { sandboxSession: sandbox, sessionWorkDir: workspace }, {
      settings: () => ({ model: info(id)?.model, permissionMode: info(id)?.permissionMode }),
      // The agent's own title, when it names the session, replaces the first prompt's.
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
    /** Calls `listener` when a session's turn ends (finished, failed or stopped) with the status it ended in. */
    onEnd(listener: (id: string, status: ChatStatus) => void) {
      ends.add(listener);
    },
    /** A session in `workspace`, with its `defaults.of(workspace)`. */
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
    /** Switches the session's agent (and so its model and mode), until its first message. */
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
    /** Starts a turn of `text` and `images`, stamped by the host's clock: every view (here or a mirror, opened whenever) counts from it. */
    begin(id: string, text: string, images: ImageAttachment[]) {
      const { chat } = open(id);
      const now = Date.now();
      set(id, chat.messages.length ? { updated: now } : { title: titleOf(text) || "Image", updated: now });
      remember(id);
      // Given as parts, the message starts its turn at once: a prompt right after it steers that turn.
      void chat.sendMessage({ parts: [...imageParts(images), ...(text ? [{ type: "text" as const, text }] : [])], metadata: { createdAt: now } });
    },
    /**
     * Runs the last prompt's turn again (Retry, after it failed): the same user message, stamped now, its reply dropped,
     * as the AI SDK resubmits a message by id. Every view sees one prompt, its turn counted from the retry.
     */
    regenerate(id: string) {
      const { chat } = open(id);
      const prompt = chat.messages.findLast((message) => message.role === "user");
      if (!prompt) throw new Error("There is no prompt to retry");
      const now = Date.now();
      set(id, { updated: now });
      void chat.sendMessage({ messageId: prompt.id, parts: prompt.parts, metadata: { ...prompt.metadata, createdAt: now } });
    },
    /** Whether a turn is live: one that can be steered, and whose approvals can be answered. */
    running: (id: string) => open(id).transport.running(),
    /** Whether the chat's status says a turn runs (from its prompt's send to its end). */
    busy: (id: string) => busy(open(id).chat.status),
    /** Adds `text` to the running turn; false when the turn cannot take it (`transport.steer`). */
    async steer(id: string, text: string) {
      const steered = await open(id).transport.steer(text);
      if (steered) set(id, { updated: Date.now() });
      return steered;
    },
    stop: (id: string) => open(id).chat.stop(),
    approve: (id: string, approvalId: string, decision: ApprovalDecision) => open(id).transport.approve(approvalId, decision),
    chat: (id: string): ChatView => open(id).chat,
    /** The session's messages, and its running turn's chunks from its start (then live; none when no turn runs): what a mirror resumes from. */
    resume(id: string) {
      const { chat, transport } = open(id);
      return { messages: chat.messages, stream: transport.replay() };
    },
  };
}
export type Sessions = ReturnType<typeof createSessions>;
