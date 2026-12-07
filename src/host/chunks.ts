// A harness turn's stream parts as the AI SDK's UI message chunks (@ai-sdk/harness keeps its own mapping internal), plus
// Koi's: file changes as `data-file-change`, subagent runs as `data-subagent`, usage as metadata, and out-of-order
// parts repaired. The transport's turn composes them.
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { asLanguageModelUsage } from "ai/internal";
import type { SubagentEvent } from "../harness/define";
import { parseJson } from "../lib/json";
import { type AgentChunk, type AgentMetadata, jsonObject, providerMetadataSchema, type Subagent } from "./messages";

type Part<T extends HarnessV1StreamPart["type"]> = Extract<HarnessV1StreamPart, { type: T }>;

/**
 * Repairs part order for the AI SDK, which fails the whole turn ("No tool invocation found") on a part about a call or
 * text it has not seen start. Such a call gets its start first (named `tool` where unknown, so an approval can still be
 * answered), such words theirs; the rest of a never-started call or text is dropped.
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

/** One harness stream part as UI message chunks; tools the harness does not declare (`dynamic`) become dynamic parts. The turn maps its own parts (start, `finish`, `error`, subagents, denied calls). */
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

/** A call's input parsed, or its text where it is not JSON: a call never fails the turn. */
function inputOf(input: string): unknown {
  return parseJson(input || "{}") ?? input;
}

/** Only a subagent step's parent (`nested`) is kept of the harness's metadata. */
function parentIn(metadata?: Record<string, Record<string, unknown>>) {
  const parentToolCallId = metadata?.koi?.parentToolCallId;
  return typeof parentToolCallId === "string" ? { koi: { parentToolCallId } } : undefined;
}

/** A failed tool's result as a short message: the text, its `message` or `error`, else "The tool failed"; never the data itself. */
export function errorText(result: unknown) {
  if (typeof result === "string") return result.trim() || "The tool failed";
  if (typeof result === "object" && result !== null) {
    if ("message" in result && typeof result.message === "string" && result.message.trim()) return result.message.trim();
    if ("error" in result && typeof result.error === "string" && result.error.trim()) return result.error.trim();
  }
  return "The tool failed";
}

/** A turn's subagent runs: each change merged and written whole as a `data-subagent` part. `settle` stops runs still going, except background ones (Claude's) when the turn finished normally. */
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

/** A turn's `finish` with usage, cost and the harness's metadata as message metadata; `turn` adds what the transport knows. */
export function finishOf(part: Part<"finish">, turn: Pick<AgentMetadata, "model" | "reportedModel" | "durationMs">): AgentChunk {
  const { inputTokenDetails, outputTokenDetails, raw, ...counts } = asLanguageModelUsage(part.totalUsage);
  const parsedRaw = jsonObject.safeParse(raw && known(raw));
  const usage = known({
    ...counts,
    inputTokenDetails: known(inputTokenDetails),
    outputTokenDetails: known(outputTokenDetails),
    raw: parsedRaw.success ? parsedRaw.data : undefined,
  });
  const parsed = providerMetadataSchema.safeParse(part.harnessMetadata ?? {});
  const providerMetadata = parsed.success && Object.keys(parsed.data).length ? parsed.data : undefined;
  const claude = providerMetadata?.["claude-code"];
  const reportedModel = claude?.modelId ?? turn.reportedModel;
  return {
    type: "finish",
    finishReason: part.finishReason.unified,
    messageMetadata: known({ ...turn, model: reportedModel ?? turn.model, reportedModel, usage, costUsd: claude?.costUsd, providerMetadata }),
  };
}

/** `value` without its undefined fields; none when nothing is left. */
export function known<T extends object>(value: T): Partial<T> | undefined {
  const kept: Partial<T> = {};
  let any = false;
  for (const key in value) if (value[key] !== undefined) (kept[key] = value[key]), (any = true);
  return any ? kept : undefined;
}
