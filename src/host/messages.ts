// The chat's message type: `UIMessage` typed with every agent's tools, metadata and data parts.
import type { DynamicToolUIPart, InferUIDataParts, InferUITools, ToolUIPart, UIMessage, UIMessageChunk } from "ai";
import { z } from "zod";
import type { claudeCodeTools } from "../harness/claude-tools";
import type { codexTools } from "../harness/codex-tools";
import { type Subagent, subagentSchema } from "../harness/subagent";
import { effortSchema } from "../harness/settings";

/** Two tool sets as one: a name both declare takes either's types. */
type Union<A, B> = { [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never) };

export type AgentTools = Union<InferUITools<typeof claudeCodeTools>, InferUITools<typeof codexTools>>;

const count = z.number().optional();
export const jsonObject = z.record(z.string(), z.json());

/** The AI SDK's `LanguageModelUsage` shape; what the agent does not report is left out. */
const usageSchema = z.object({
  inputTokens: count,
  inputTokenDetails: z.object({ noCacheTokens: count, cacheReadTokens: count, cacheWriteTokens: count }).optional(),
  outputTokens: count,
  outputTokenDetails: z.object({ textTokens: count, reasoningTokens: count }).optional(),
  totalTokens: count,
  raw: jsonObject.optional(),
});

/** What each harness adds to a turn's `finish` (`harnessMetadata`), keyed by agent. */
const claudeModelUsage = z.object({
  inputTokens: count, outputTokens: count, thinkingTokens: count,
  cacheReadInputTokens: count, cacheCreationInputTokens: count,
  cacheCreationEphemeral5mInputTokens: count, cacheCreationEphemeral1hInputTokens: count,
  costUSD: count, webSearchRequests: count, contextWindow: count, maxOutputTokens: count,
  canonicalModel: z.string().optional(),
}).catchall(z.json());

export const providerMetadataSchema = z.object({
  "claude-code": z.object({
    sessionId: z.string(), costUsd: z.number(), sessionCostUsd: z.number(), durationMs: z.number(), numTurns: z.number(),
    modelId: z.string(),
    sessionModelUsage: z.record(z.string(), claudeModelUsage),
  }).partial().catchall(z.json()).optional(),
  codex: z.object({ threadId: z.string(), turnId: z.string() }).partial().catchall(z.json()).optional(),
}).catchall(jsonObject);

export const metadataSchema = z.object({
  /** A prompt's: when the host took it (ms since the epoch, host clock). */
  createdAt: z.number().optional(),
  /** A reply's completion time on the host clock. */
  completedAt: z.number().optional(),
  /** A reply's harness and model for this turn, independent of later session settings. */
  harness: z.string().optional(),
  model: z.string().optional(),
  requestedModel: z.string().optional(),
  reportedModel: z.string().optional(),
  effort: effortSchema.optional(),
  permissionMode: z.string().optional(),
  usage: usageSchema.optional(),
  /** A finished reply's: cost in US dollars, where the agent says (Claude Code). */
  costUsd: z.number().optional(),
  /** A finished reply's: prompt to end in ms, approvals included. */
  durationMs: z.number().optional(),
  providerMetadata: providerMetadataSchema.optional(),
});

/**
 * Why an autonomous (unprompted) reply began, the first part of that reply: `subagent`, the background runs whose
 * completion woke the agent (several that landed before or during the wake are one marker); `agent`, an autonomous turn
 * whose cause is unknown (an adapter's own). `name` is the run's name when it ended; its status is read live from the run.
 */
export const wakeSchema = z.object({
  cause: z.enum(["subagent", "agent"]),
  runs: z.array(z.object({ toolCallId: z.string(), name: z.string(), status: z.enum(["done", "failed", "stopped"]) })),
  at: z.number(),
});
export type Wake = z.infer<typeof wakeSchema>;

export const dataSchemas = {
  "file-change": z.object({ event: z.enum(["create", "modify", "delete"]), path: z.string() }),
  subagent: subagentSchema,
  wake: wakeSchema,
  /** A mid-turn message the agent has not taken in yet; a `steering-message` part with its id follows once it has. */
  steer: z.object({ text: z.string() }),
};

export type AgentMetadata = z.infer<typeof metadataSchema>;
type AgentData = InferUIDataParts<typeof dataSchemas>;
export type AgentMessage = UIMessage<AgentMetadata, AgentData, AgentTools>;
export type AgentChunk = UIMessageChunk<AgentMetadata, AgentData>;
export type AgentPart = AgentMessage["parts"][number];
export type ToolPart = ToolUIPart<AgentTools> | DynamicToolUIPart;
export type { Subagent };
/** A run the host no longer drives while its record says it runs is `stopped`, or `lost` (a background run whose channel is gone). */
export type SubagentStatus = Subagent["status"] | "lost";

/** Why `message` is an autonomous reply (its first part), if it is one. */
export function wakeOf(message: AgentMessage): Wake | undefined {
  const first = message.parts[0];
  return first?.type === "data-wake" ? first.data : undefined;
}

/** The tool call of the subagent `part` is a step of; none for the main agent's own. */
export function parentOf(part: AgentPart): string | undefined {
  const metadata = "callProviderMetadata" in part ? part.callProviderMetadata : "providerMetadata" in part ? part.providerMetadata : undefined;
  const id = metadata?.koi?.parentToolCallId;
  return typeof id === "string" ? id : undefined;
}

/** A call that starts a subagent: Claude's Agent (once Task), Codex's spawned agent. */
export const startsSubagent = (part: AgentPart) => part.type === "tool-Agent" || part.type === "tool-spawnAgent" || (part.type === "dynamic-tool" && part.toolName === "Task");

export type SubagentRun = { toolCallId: string; call?: ToolPart; info?: Subagent; steps: AgentPart[]; message: AgentMessage };

const isToolPart = (part: AgentPart): part is ToolPart => part.type === "dynamic-tool" || part.type.startsWith("tool-");

/** The run `toolCallId` started, from the newest reply that holds it. */
export function subagentRun(messages: AgentMessage[], toolCallId: string): SubagentRun | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const call = message.parts.find((part): part is ToolPart => isToolPart(part) && part.toolCallId === toolCallId);
    const info = message.parts.find((part) => part.type === "data-subagent" && part.id === toolCallId);
    if (!call && !info) continue;
    const steps = message.parts.filter((part) => parentOf(part) === toolCallId);
    return { toolCallId, call, info: info?.type === "data-subagent" ? info.data : undefined, steps, message };
  }
}

export function subagentsIn(message: AgentMessage): SubagentRun[] {
  const ids = message.parts.flatMap((part) => (part.type === "data-subagent" && part.id ? [part.id] : isToolPart(part) && startsSubagent(part) ? [part.toolCallId] : []));
  return [...new Set(ids)].flatMap((id) => subagentRun([message], id) ?? []);
}

export const stepCalls = (run: SubagentRun) => run.steps.filter(isToolPart);

/** What a finished call says of its run; a call still in flight says nothing. */
const callStatus: Partial<Record<DynamicToolUIPart["state"], Subagent["status"]>> = { "output-error": "failed", "output-denied": "failed", "output-available": "done" };

/** A run's record's status, else its call's; one that runs on record but that nothing on the host drives (`live`) is `lost` (background) or `stopped`. */
export function statusOf(run: SubagentRun, live: boolean): SubagentStatus {
  const status: Subagent["status"] = run.info?.status ?? (run.call ? callStatus[run.call.state] : undefined) ?? "running";
  if (status !== "running" || live) return status;
  return run.info?.background ? "lost" : "stopped";
}
