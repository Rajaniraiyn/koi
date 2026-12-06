// A harness turn's stream parts as the AI SDK's UI message chunks, mapped as
// `HarnessAgent` maps them (@ai-sdk/harness keeps its `translateStreamPart`
// internal, and it maps to `streamText` parts, not UI chunks), and what Koi
// adds: a file change as a `data-file-change` part, a subagent's run as a
// `data-subagent` part kept whole, a turn's usage as the reply's metadata, and
// parts the harness sent out of order repaired before the SDK sees them. Each
// is one small piece; the transport's turn composes them.
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { SubagentEvent } from "../harness/define";
import { type AgentChunk, type AgentMetadata, providerMetadataSchema, type Subagent } from "./messages";

type Part<T extends HarnessV1StreamPart["type"]> = Extract<HarnessV1StreamPart, { type: T }>;

/**
 * Repairs the order of a turn's parts, as the AI SDK needs it: a part about a call or a text the reply has not started
 * (a result for a call it never saw, an approval asked before its call came, words after their text ended) would fail
 * the whole turn there ("No tool invocation found"), its status an error and every word after it lost. Such a call
 * gets its start first (named `tool` where its name is unknown, so an approval can still be answered), such words
 * theirs, and the rest of a call or a text that never started (its input's pieces, its end) is dropped.
 */
export function repairOrder() {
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
 * One harness stream part as UI message chunks: tools the harness declares are typed parts, others (`dynamic`) dynamic
 * ones. A turn's own parts (its start, `finish`, `error`, subagent news, denied calls) are the turn's to map, not this.
 */
export function toChunks(part: HarnessV1StreamPart, dynamic: (toolName: string) => boolean): AgentChunk[] {
  switch (part.type) {
    case "stream-start": return [{ type: "start-step" }];
    case "finish-step": return [{ type: "finish-step" }];
    case "text-start": case "reasoning-start":
      return [{ type: part.type, id: part.id, providerMetadata: parentIn(part.harnessMetadata) }];
    case "text-delta": case "reasoning-delta":
      return [{ type: part.type, id: part.id, delta: part.delta }];
    case "text-end": case "reasoning-end":
      return [{ type: part.type, id: part.id }];
    case "tool-input-start":
      return [{ type: part.type, toolCallId: part.id, toolName: part.toolName, providerExecuted: part.providerExecuted, dynamic: dynamic(part.toolName), providerMetadata: parentIn(part.providerMetadata) }];
    case "tool-input-delta":
      return [{ type: part.type, toolCallId: part.id, inputTextDelta: part.delta }];
    case "tool-call":
      return [{ type: "tool-input-available", toolCallId: part.toolCallId, toolName: part.toolName, input: inputOf(part.input), providerExecuted: part.providerExecuted, dynamic: dynamic(part.toolName), providerMetadata: parentIn(part.providerMetadata) }];
    case "tool-approval-request":
      return [{ type: part.type, approvalId: part.approvalId, toolCallId: part.toolCallId }];
    case "tool-result":
      return [part.isError
        ? { type: "tool-output-error", toolCallId: part.toolCallId, errorText: errorText(part.result), providerExecuted: true, dynamic: dynamic(part.toolName) }
        : { type: "tool-output-available", toolCallId: part.toolCallId, output: part.result, providerExecuted: true, dynamic: dynamic(part.toolName) }];
    case "file-change": return [{ type: "data-file-change", data: { event: part.event, path: part.path } }];
    default: return [];
  }
}

/** A call's input as the harness sent it (JSON), or its text where it is not JSON: a call never fails the turn. */
function inputOf(input: string): unknown {
  try {
    return JSON.parse(input || "{}");
  } catch {
    return input;
  }
}

/** A subagent's step's parent (`nested`), alone of what the harness's metadata holds; none for the main agent's own. */
function parentIn(metadata?: Record<string, Record<string, unknown>>) {
  const parentToolCallId = metadata?.koi?.parentToolCallId;
  return typeof parentToolCallId === "string" ? { koi: { parentToolCallId } } : undefined;
}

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

/**
 * A turn's subagent runs: each change merged into its run, written whole as its `data-subagent` part (which replaces
 * the one before), timed by the host's clock. `settle` ends every run still going with its turn, except, when the turn
 * finished as it should, one that runs in the background (Claude's), whose end this turn cannot hear any more.
 */
export function subagentRuns(write: (chunk: AgentChunk) => void) {
  const runs = new Map<string, Subagent>();
  const put = (id: string, run: Subagent) => (runs.set(id, run), write({ type: "data-subagent", id, data: run }));
  return {
    change({ type: _, toolCallId, ...change }: SubagentEvent) {
      const before = runs.get(toolCallId);
      const run: Subagent = { status: "running", startedAt: Date.now(), ...before, ...known(change) };
      if (run.status !== "running" && before?.status === "running") run.endedAt = Date.now();
      put(toolCallId, run);
    },
    settle(finished: boolean) {
      for (const [id, run] of runs)
        if (run.status === "running" && !(finished && run.background)) put(id, { ...run, status: "stopped", endedAt: Date.now() });
    },
  };
}

/**
 * A turn's end, with what the turn used as the message's metadata (`messageMetadata` on `finish`, as the AI SDK's
 * `toUIMessageStream` gives it): the tokens in `LanguageModelUsage`'s shape, the cost where the agent says, and the
 * harness's own `harnessMetadata` as `providerMetadata`; `turn` adds the model and duration the transport knows.
 */
export function finishOf(part: Part<"finish">, turn: Pick<AgentMetadata, "model" | "durationMs">): AgentChunk {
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
  return { type: "finish", finishReason: part.finishReason.unified, messageMetadata: known({ ...turn, usage, costUsd: providerMetadata?.["claude-code"]?.costUsd, providerMetadata }) };
}

/** `value` without what is unknown, so a message's metadata holds only what the agent reported; none when nothing is. */
export function known<T extends object>(value: T): Partial<T> | undefined {
  const kept: Partial<T> = {};
  let any = false;
  for (const key in value) if (value[key] !== undefined) (kept[key] = value[key]), (any = true);
  return any ? kept : undefined;
}
