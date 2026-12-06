// An AI SDK `ChatTransport` over a harness session. Each sent message is a
// prompt turn, streamed as a UI message stream (`createUIMessageStream`) of the
// harness's stream parts. The user's answers to approvals and messages sent
// mid-turn (steering) join that stream as the SDK's own chunks, a steer once
// the agent takes it in. The running
// turn's chunks are kept, so a late reader (`reconnectToStream`: a mirror
// opening the session, or reconnecting) replays the turn, then follows it live.
// A subagent's steps are the reply's own parts, marked with their parent call;
// its run (task, status, times, report) is a `data-subagent` part the
// transport keeps whole from the harness's changes to it.
import type { HarnessV1Prompt, HarnessV1StartOptions, HarnessV1StreamPart } from "@ai-sdk/harness";
import { type ChatTransport, createUIMessageStream, generateId, type UIMessageStreamWriter } from "ai";
import { type ApprovalDecision, type Harness, isSubagentEvent, type PromptControl, type Session, type SubagentEvent } from "../harness/define";
import { type AgentChunk, type AgentMessage, type AgentMetadata, providerMetadataSchema, type Subagent } from "./messages";

type Turn = { writer: UIMessageStreamWriter<AgentMessage>; control: Promise<PromptControl>; replay: Replay };

export type SessionHooks = {
  /** The model and permission mode of the next turn. */
  settings(): Pick<AgentMetadata, "model" | "permissionMode">;
  /** The agent's own title for the session, whenever it names or renames it. */
  onTitle(title: string): void;
  /** A turn started: its user message is in the chat, and `reconnectToStream` replays it. */
  onTurn(): void;
};

export function harnessTransport(harness: Harness, start: Omit<HarnessV1StartOptions, "sessionId">, hooks: SessionHooks) {
  let session: Promise<Session> | undefined;
  let turn: Turn | undefined;
  /** The running turn's control, once it has started. */
  const control = async () => (turn ? await turn.control : undefined);
  /** The running turn's chunks from its start, then live; none when no turn runs. */
  const replay = () => turn?.replay.read() ?? null;
  /** The calls each approval asks about, and those the user denied: a denied call's error is the SDK's `tool-output-denied`. */
  const asked = new Map<string, string>();
  const denied = new Set<string>();
  return {
    resumeStreamIsReplay: true,
    async sendMessages({ chatId, messages, abortSignal }) {
      const { model, permissionMode } = hooks.settings();
      const prompt = promptOf(messages.at(-1));
      // The turn counts from when the host took its prompt, as every view's timer does.
      const startedAt = messages.at(-1)?.metadata?.createdAt ?? Date.now();
      let writer!: Turn["writer"];
      let started!: Turn["control"];
      const stream = createUIMessageStream<AgentMessage>({
        onError: message,
        async execute(options) {
          writer = options.writer;
          writer.write({ type: "start", messageMetadata: known({ model, permissionMode }) });
          started = (async () => {
            session ??= Promise.resolve(harness.doStart({ ...start, sessionId: chatId })).then((open) => (open.observeTitle(hooks.onTitle), open));
            const open = await session;
            if (permissionMode) await open.setPermissionMode(permissionMode);
            /** The model the agent says the turn runs, where none was chosen. */
            let reported: string | undefined;
            const runs = subagentRuns((chunk) => writer.write(chunk));
            const known = whole();
            const emit = (each: HarnessV1StreamPart) => known(each).forEach(take);
            const take = (part: HarnessV1StreamPart) => {
              if (part.type === "stream-start") reported = part.modelId;
              if (part.type === "raw" && isSubagentEvent(part.rawValue)) return runs.change(part.rawValue);
              if (part.type === "finish") {
                runs.end(part.finishReason.unified);
                return writer.write(finishOf(part, { model: model ?? reported, durationMs: Date.now() - startedAt }));
              }
              if (part.type === "tool-approval-request") asked.set(part.approvalId, part.toolCallId);
              if (part.type === "tool-result" && part.isError && denied.delete(part.toolCallId)) return writer.write({ type: "tool-output-denied", toolCallId: part.toolCallId });
              toChunks(part, harness).forEach((chunk) => writer.write(chunk));
            };
            return open.doPromptTurn({ prompt, model, tools: [], skills: [], abortSignal, emit });
          })();
          await (await started).done;
        },
      });
      const current: Turn = { writer, control: started, replay: replayable(stream, () => turn === current && (turn = undefined)) };
      turn = current;
      // Stopped: the turn ends here and for every reader, and what the agent still sends is dropped.
      abortSignal?.addEventListener("abort", () => current.replay.end({ type: "abort" }), { once: true });
      hooks.onTurn();
      return current.replay.read();
    },
    reconnectToStream: async () => replay(),
    replay,
    /** Whether a turn runs. */
    running: () => turn !== undefined,
    async approve(approvalId: string, decision: ApprovalDecision) {
      const approved = decision !== "deny";
      const call = asked.get(approvalId);
      asked.delete(approvalId);
      if (!approved && call) denied.add(call);
      turn?.writer.write({ type: "tool-approval-response", approvalId, approved, providerExecuted: true });
      await (await control())?.submitToolApproval({ approvalId, approved, session: decision === "allow-session" });
    },
    /**
     * Adds `text` to the running turn; false when none runs (or it ended meanwhile), or its agent takes no message
     * mid-turn. It waits as a `data-steer` part until the agent takes it in, then joins the reply where it did, as the
     * SDK's `steering-message` (with the same id).
     */
    async steer(text: string) {
      const current = turn;
      const control = await current?.control;
      if (!current || !control?.submitUserMessage || turn !== current) return false;
      const id = generateId();
      current.writer.write({ type: "data-steer", id, data: { text } });
      const taken = control.submitUserMessage(text);
      // Not taken in (the turn ended, or the agent refused it): it stays a `data-steer`, shown as not delivered.
      const join = () => turn === current && current.writer.write({ type: "steering-message", id, parts: [{ type: "text", text }] });
      void Promise.resolve(taken).then(join, () => {});
      return true;
    },
    /** Changes the running session's mode; a session not started yet takes it with its first turn. */
    setPermissionMode: (mode: string) => session?.then((open) => open.setPermissionMode(mode)),
    close: () => void session?.then((open) => open.doDestroy()),
  } satisfies ChatTransport<AgentMessage> & Record<string, unknown>;
}

/**
 * A turn's parts as the AI SDK takes them: a part about a call or a text the reply has not started (a result for a call
 * it never saw, an approval asked before its call came, words after their text ended) would fail the whole turn there
 * ("No tool invocation found"), its status an error and every word after it lost. Such a call gets its start first (a
 * dynamic call where its name is unknown, so an approval can still be answered), such words theirs, and the rest of a
 * call or a text that never started (its input's pieces, its end) is dropped.
 */
function whole() {
  const calls = new Set<string>();
  const texts = new Set<string>();
  return (part: HarnessV1StreamPart): HarnessV1StreamPart[] => {
    switch (part.type) {
      case "tool-input-start": calls.add(part.id); return [part];
      case "tool-call": calls.add(part.toolCallId); return [part];
      case "tool-input-delta": case "tool-input-end": return calls.has(part.id) ? [part] : [];
      case "tool-result": case "tool-approval-request": {
        if (calls.has(part.toolCallId)) return [part];
        calls.add(part.toolCallId);
        const toolName = part.type === "tool-result" ? part.toolName : "tool";
        return [{ type: "tool-call", toolCallId: part.toolCallId, toolName, input: "{}", providerExecuted: true }, part];
      }
      case "text-start": case "reasoning-start": texts.add(part.id); return [part];
      case "text-delta": case "reasoning-delta": {
        if (texts.has(part.id)) return [part];
        texts.add(part.id);
        return [{ type: part.type === "text-delta" ? "text-start" : "reasoning-start", id: part.id, harnessMetadata: part.harnessMetadata }, part];
      }
      case "text-end": case "reasoning-end": return texts.delete(part.id) ? [part] : [];
      default: return [part];
    }
  };
}

/**
 * A turn's subagent runs: each change merged into its run, written whole as its `data-subagent` part (which replaces
 * the one before), timed by the host's clock. At the turn's end, a run still going stops with it, unless it runs in the
 * background (Claude's), whose end this turn cannot hear any more.
 */
function subagentRuns(write: (chunk: AgentChunk) => void) {
  const runs = new Map<string, Subagent>();
  const put = (id: string, run: Subagent) => (runs.set(id, run), write({ type: "data-subagent", id, data: run }));
  return {
    change({ type: _, toolCallId, ...change }: SubagentEvent) {
      const before = runs.get(toolCallId);
      const run: Subagent = { status: "running", startedAt: Date.now(), ...before, ...known(change) };
      if (run.status !== "running" && before?.status === "running") run.endedAt = Date.now();
      put(toolCallId, run);
    },
    end(reason: string) {
      for (const [id, run] of runs)
        if (run.status === "running" && (!run.background || reason !== "stop")) put(id, { ...run, status: "stopped", endedAt: Date.now() });
    },
  };
}

type Replay = ReturnType<typeof replayable>;

/** A stream's chunks, kept while it runs: each `read` gets them from the start, then live (the AI SDK's resumable streams, in memory). */
function replayable(source: ReadableStream<AgentChunk>, onEnd: () => void) {
  const chunks: AgentChunk[] = [];
  const readers = new Set<ReadableStreamDefaultController<AgentChunk>>();
  const reader = source.getReader();
  let ended = false;
  const push = (chunk: AgentChunk) => (chunks.push(chunk), readers.forEach((each) => each.enqueue(chunk)));
  /** Ends the stream for every reader, early with a `last` chunk. */
  const end = (last?: AgentChunk) => {
    if (ended) return;
    if (last) push(last);
    ended = true;
    readers.forEach((each) => each.close());
    readers.clear();
    void reader.cancel();
    onEnd();
  };
  (async () => {
    for (let next; !(next = await reader.read()).done && !ended; ) push(next.value);
  })().finally(() => end());
  return {
    read() {
      let self!: ReadableStreamDefaultController<AgentChunk>;
      return new ReadableStream<AgentChunk>({
        start(controller) {
          self = controller;
          chunks.forEach((chunk) => controller.enqueue(chunk));
          if (ended) controller.close();
          else readers.add(controller);
        },
        cancel: () => void readers.delete(self),
      });
    },
    end,
  };
}

/** A user message as a turn's prompt: its text, or its text and images (`file` parts with `data:` URLs). */
function promptOf(message: AgentMessage | undefined): HarnessV1Prompt {
  const parts = message?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  const images = parts.flatMap((part) => (part.type === "file" && part.mediaType.startsWith("image/") ? [{ type: "image" as const, image: part.url, mediaType: part.mediaType }] : []));
  if (!images.length) return text;
  return { role: "user", content: [...(text ? [{ type: "text" as const, text }] : []), ...images] };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * One harness stream part as UI message chunks, as `HarnessAgent` maps them: tools the harness declares are typed
 * parts, others dynamic. The turn's `start` is the transport's, and a file change is a typed `data-file-change` part.
 */
function toChunks(part: HarnessV1StreamPart, harness: Harness): AgentChunk[] {
  const dynamic = (toolName: string) => !(toolName in harness.builtinTools);
  switch (part.type) {
    case "stream-start": return [{ type: "start-step" }];
    case "text-start": case "reasoning-start":
      return [{ type: part.type, id: part.id, providerMetadata: parentIn(part.harnessMetadata) }];
    case "text-end": case "reasoning-end":
      return [{ type: part.type, id: part.id }];
    case "text-delta": case "reasoning-delta":
      return [{ type: part.type, id: part.id, delta: part.delta }];
    case "tool-input-start":
      return [{ type: part.type, toolCallId: part.id, toolName: part.toolName, providerExecuted: part.providerExecuted, dynamic: dynamic(part.toolName), providerMetadata: parentIn(part.providerMetadata) }];
    case "tool-input-delta":
      return [{ type: part.type, toolCallId: part.id, inputTextDelta: part.delta }];
    case "tool-call":
      return [{ type: "tool-input-available", toolCallId: part.toolCallId, toolName: part.toolName, input: JSON.parse(part.input || "{}"), providerExecuted: part.providerExecuted, dynamic: dynamic(part.toolName), providerMetadata: parentIn(part.providerMetadata) }];
    case "tool-approval-request":
      return [{ type: part.type, approvalId: part.approvalId, toolCallId: part.toolCallId }];
    case "tool-result":
      return [part.isError
        ? { type: "tool-output-error", toolCallId: part.toolCallId, errorText: errorText(part.result), providerExecuted: true, dynamic: dynamic(part.toolName) }
        : { type: "tool-output-available", toolCallId: part.toolCallId, output: part.result, providerExecuted: true, dynamic: dynamic(part.toolName) }];
    case "file-change": return [{ type: "data-file-change", data: { event: part.event, path: part.path } }];
    case "finish-step": return [{ type: "finish-step" }];
    case "finish": return [finishOf(part, {})];
    case "error": return [{ type: "error", errorText: message(part.error) }];
    default: return [];
  }
}

/** A subagent's step's parent (`nested`), alone of what the harness's metadata holds; none for the main agent's own. */
const parentIn = (metadata: Record<string, Record<string, unknown>> | undefined) => {
  const parentToolCallId = metadata?.koi?.parentToolCallId;
  return typeof parentToolCallId === "string" ? { koi: { parentToolCallId } } : undefined;
};

/**
 * A failed tool's error, as a short message: the adapters report one as text (a command that exited non-zero is no
 * error: its result is its output). Any other result says its `message` or `error`, or that the tool failed; never the
 * data itself.
 */
export function errorText(result: unknown) {
  if (typeof result === "string") return result.trim() || "The tool failed";
  if (typeof result === "object" && result !== null) {
    if ("message" in result && typeof result.message === "string" && result.message.trim()) return result.message.trim();
    if ("error" in result && typeof result.error === "string" && result.error.trim()) return result.error.trim();
  }
  return "The tool failed";
}

/** Leaves out what is unknown, so a message's metadata holds only what the agent reported. */
const known = <T extends object>(value: T): T | undefined => {
  const kept = Object.fromEntries(Object.entries(value).filter(([, each]) => each !== undefined));
  return Object.keys(kept).length ? (kept as T) : undefined;
};

/**
 * A turn's end, with what the turn used as the message's metadata (`messageMetadata` on `finish`, as the AI SDK's
 * `toUIMessageStream` gives it): the tokens in `LanguageModelUsage`'s shape, the cost where the agent says, and the
 * harness's own `harnessMetadata` as `providerMetadata`; `turn` adds the model and duration the transport knows.
 */
function finishOf(part: Extract<HarnessV1StreamPart, { type: "finish" }>, turn: Pick<AgentMetadata, "model" | "durationMs">): AgentChunk {
  const { inputTokens, outputTokens } = part.totalUsage;
  const usage = known({
    inputTokens: inputTokens.total,
    inputTokenDetails: known({ noCacheTokens: inputTokens.noCache, cacheReadTokens: inputTokens.cacheRead, cacheWriteTokens: inputTokens.cacheWrite }),
    outputTokens: outputTokens.total,
    outputTokenDetails: known({ textTokens: outputTokens.text, reasoningTokens: outputTokens.reasoning }),
    totalTokens: inputTokens.total === undefined && outputTokens.total === undefined ? undefined : (inputTokens.total ?? 0) + (outputTokens.total ?? 0),
  });
  const parsed = providerMetadataSchema.safeParse(part.harnessMetadata ?? {});
  const providerMetadata = parsed.success ? known(parsed.data) : undefined;
  const messageMetadata = known({ ...turn, usage, costUsd: providerMetadata?.["claude-code"]?.costUsd, providerMetadata });
  return { type: "finish", finishReason: part.finishReason.unified, messageMetadata };
}
