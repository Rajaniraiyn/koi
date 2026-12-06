// An AI SDK `ChatTransport` over a harness session. Each sent message is a
// prompt turn (`Turn`): the harness's stream parts as the SDK's UI message
// chunks (./chunks), with the user's answers to approvals and messages sent
// mid-turn (steering) joining them as the SDK's own chunks, a steer once the
// agent takes it in. A turn's chunks are kept while it runs, so a late reader
// (`reconnectToStream`: a mirror opening the session, or reconnecting) replays
// the turn, then follows it live.
import type { HarnessV1Prompt, HarnessV1StartOptions, HarnessV1StreamPart } from "@ai-sdk/harness";
import { type ChatTransport, generateId } from "ai";
import { type ApprovalDecision, type Harness, isSubagentEvent, type PromptControl, type Session } from "../harness/define";
import { messageOf } from "../lib/errors";
import { finishOf, known, repairOrder, subagentRuns, toChunks } from "./chunks";
import type { AgentChunk, AgentMessage, AgentMetadata } from "./messages";

export { errorText } from "./chunks";

export type SessionHooks = {
  /** The model and permission mode of the next turn. */
  settings(): Pick<AgentMetadata, "model" | "permissionMode">;
  /** The agent's own title for the session, whenever it names or renames it. */
  onTitle(title: string): void;
  /** A turn started: its user message is in the chat, and `reconnectToStream` replays it. */
  onTurn(): void;
};

/**
 * The transport of one session. Besides the SDK's `ChatTransport`, the host drives the running turn with it: whether
 * one `running()`, `steer()` it, `approve()` its calls, `replay()` it for a mirror; and the session's mode and end.
 */
export function harnessTransport(harness: Harness, start: Omit<HarnessV1StartOptions, "sessionId">, hooks: SessionHooks) {
  let session: Promise<Session> | undefined;
  /** The last turn, running or ended. */
  let turn: Turn | undefined;
  /** The session, started with its first turn (and again after it failed to start). */
  const open = (sessionId: string) =>
    (session ??= Promise.resolve(harness.doStart({ ...start, sessionId })).then(
      (opened) => (opened.observeTitle(hooks.onTitle), opened),
      (error) => {
        session = undefined;
        throw error;
      },
    ));
  const running = () => turn?.running === true;
  /** The running turn's chunks from its start, then live; none when no turn runs. */
  const replay = () => (turn?.running ? turn.read() : null);
  return {
    resumeStreamIsReplay: true,
    async sendMessages({ chatId, messages, abortSignal }) {
      const prompt = messages.at(-1);
      turn?.stop();
      const current = (turn = createTurn({
        harness,
        open: () => open(chatId),
        prompt: promptOf(prompt),
        ...hooks.settings(),
        // The turn counts from when the host took its prompt, as every view's timer does.
        startedAt: prompt?.metadata?.createdAt ?? Date.now(),
      }));
      abortSignal?.addEventListener("abort", current.stop, { once: true });
      hooks.onTurn();
      return current.read();
    },
    reconnectToStream: async () => replay(),
    replay,
    /** Whether a turn runs: false from the moment it ends, however it ends. */
    running,
    approve: async (approvalId: string, decision: ApprovalDecision) => turn?.approve(approvalId, decision),
    /**
     * Adds `text` to the running turn; false when none runs (or it ended meanwhile), or its agent takes no message
     * mid-turn. It waits as a `data-steer` part until the agent takes it in, then joins the reply where it did, as the
     * SDK's `steering-message` (with the same id); one the turn ended before taking stays a `data-steer`.
     */
    steer: async (text: string) => (await turn?.steer(text)) ?? false,
    /** Changes the running session's mode; a session not started yet takes it with its first turn. */
    setPermissionMode: async (mode: string) => session?.then((opened) => opened.setPermissionMode(mode), () => {}),
    /** Ends the session, and the turn it runs. */
    close() {
      turn?.stop();
      void session?.then((opened) => opened.doDestroy(), () => {});
    },
  } satisfies ChatTransport<AgentMessage> & Record<string, unknown>;
}

type Turn = ReturnType<typeof createTurn>;

type TurnOptions = Pick<AgentMetadata, "model" | "permissionMode"> & {
  harness: Harness;
  open(): Promise<Session>;
  prompt: HarnessV1Prompt;
  startedAt: number;
};

/**
 * One prompt's turn, which ends exactly once, whatever ends it: the harness's `finish`, an `error` part, the harness
 * failing (its session, its turn or its `done`), `stop` (the user, or a new turn), or the harness returning without a
 * finish. Ended, it is no longer `running`, the harness is told to stop if it still runs, its subagent runs are
 * settled, every reader's stream closes, and what the agent sends after is dropped.
 */
function createTurn({ harness, open, prompt, model, permissionMode, startedAt }: TurnOptions) {
  const log = replayLog();
  const stopping = new AbortController();
  const runs = subagentRuns(log.push);
  const repair = repairOrder();
  const dynamic = (toolName: string) => !(toolName in harness.builtinTools);
  /** The calls each approval asks about, and those the user denied: a denied call's error is the SDK's `tool-output-denied`. */
  const asked = new Map<string, string>();
  const denied = new Set<string>();
  /** Whether the harness is through with the turn (it finished, or its `done` resolved), so it needs no telling to stop. */
  let done = false;
  /** The model the agent says the turn runs, where none was chosen. */
  let reported: string | undefined;

  function end(last?: AgentChunk, finished = false) {
    if (log.ended) return;
    runs.settle(finished);
    if (last) log.push(last);
    log.close();
    if (!done) stopping.abort();
  }

  const take = (part: HarnessV1StreamPart) => {
    if (log.ended) return;
    switch (part.type) {
      case "stream-start":
        reported = part.modelId;
        break;
      case "raw":
        if (isSubagentEvent(part.rawValue)) return runs.change(part.rawValue);
        break;
      case "tool-approval-request":
        asked.set(part.approvalId, part.toolCallId);
        break;
      case "tool-result":
        if (part.isError && denied.delete(part.toolCallId)) return log.push({ type: "tool-output-denied", toolCallId: part.toolCallId });
        break;
      // The AI SDK ends a reply at its first error: so does the turn.
      case "error":
        return end({ type: "error", errorText: messageOf(part.error) });
      case "finish":
        done = true;
        return end(finishOf(part, { model: model ?? reported, durationMs: Date.now() - startedAt }), part.finishReason.unified === "stop");
    }
    toChunks(part, dynamic).forEach(log.push);
  };

  // The reply's id is the turn's: every reader, replaying or live, builds the same message.
  log.push({ type: "start", messageId: generateId(), messageMetadata: known({ model, permissionMode }) });
  const control: Promise<PromptControl | undefined> = (async () => {
    const session = await open();
    if (permissionMode) await session.setPermissionMode(permissionMode);
    // Stopped while the session started: the harness is never asked.
    if (stopping.signal.aborted) return undefined;
    return session.doPromptTurn({ prompt, model, tools: [], skills: [], abortSignal: stopping.signal, emit: (part) => repair(part).forEach(take) });
  })();
  control
    .then((started) => started?.done)
    .then(
      () => ((done = true), end()),
      // Failed, it may still run some of it: it is told to stop all the same.
      (error) => end({ type: "error", errorText: messageOf(error) }),
    );
  const controlled = control.catch(() => undefined);

  return {
    get running() {
      return !log.ended;
    },
    read: log.read,
    stop: () => end({ type: "abort" }),
    async approve(approvalId: string, decision: ApprovalDecision) {
      const approved = decision !== "deny";
      const call = asked.get(approvalId);
      asked.delete(approvalId);
      if (!approved && call) denied.add(call);
      log.push({ type: "tool-approval-response", approvalId, approved, providerExecuted: true });
      await (await controlled)?.submitToolApproval({ approvalId, approved, session: decision === "allow-session" });
    },
    async steer(text: string) {
      const started = await controlled;
      if (!started?.submitUserMessage || log.ended) return false;
      const id = generateId();
      log.push({ type: "data-steer", id, data: { text } });
      const join = () => log.push({ type: "steering-message", id, parts: [{ type: "text", text }] });
      // Refused, or the turn ends first: it stays a `data-steer`, shown as not delivered.
      void Promise.resolve(started.submitUserMessage(text)).then(join, () => {});
      return true;
    },
  };
}

/**
 * A turn's chunks, kept while it runs: each `read` gets them from the start, then live, until `close` (the AI SDK's
 * resumable streams, in memory). Each reader pulls at its own pace from the one log; a closed log keeps nothing.
 */
function replayLog() {
  let chunks: AgentChunk[] = [];
  let ended = false;
  let wake = () => {};
  let changed = new Promise<void>((resolve) => (wake = resolve));
  const notify = () => {
    wake();
    changed = new Promise<void>((resolve) => (wake = resolve));
  };
  return {
    get ended() {
      return ended;
    },
    push(chunk: AgentChunk) {
      if (ended) return;
      chunks.push(chunk);
      notify();
    },
    close() {
      ended = true;
      chunks = [];
      notify();
    },
    read() {
      const kept = chunks;
      let index = 0;
      return new ReadableStream<AgentChunk>({
        async pull(controller) {
          while (index >= kept.length && !ended) await changed;
          while (index < kept.length) controller.enqueue(kept[index++]);
          if (ended) controller.close();
        },
      });
    },
  };
}

/** A user message as a turn's prompt: its text, or its text and images (`file` parts with `data:` URLs). */
function promptOf(message?: AgentMessage): HarnessV1Prompt {
  const parts = message?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  const images = parts.flatMap((part) => (part.type === "file" && part.mediaType.startsWith("image/") ? [{ type: "image" as const, image: part.url, mediaType: part.mediaType }] : []));
  if (!images.length) return text;
  return { role: "user", content: [...(text ? [{ type: "text" as const, text }] : []), ...images] };
}
