// The chat's message type: `UIMessage` typed with every agent's tools, metadata and data parts.
import type { DynamicToolUIPart, InferUIDataParts, InferUITools, ToolUIPart, UIMessage, UIMessageChunk } from "ai";
import { z } from "zod";
import type { claudeCodeTools } from "../harness/claude-code";
import type { codexTools } from "../harness/codex";

/** Two tool sets as one: a name both declare takes either's types. */
type Union<A, B> = { [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never) };

export type AgentTools = Union<InferUITools<typeof claudeCodeTools>, InferUITools<typeof codexTools>>;

const count = z.number().optional();

/** The AI SDK's `LanguageModelUsage` shape; what the agent does not report is left out. */
const usageSchema = z.object({
  inputTokens: count,
  inputTokenDetails: z.object({ noCacheTokens: count, cacheReadTokens: count, cacheWriteTokens: count }).optional(),
  outputTokens: count,
  outputTokenDetails: z.object({ textTokens: count, reasoningTokens: count }).optional(),
  totalTokens: count,
});

/** What each harness adds to a turn's `finish` (`harnessMetadata`), keyed by agent. */
export const providerMetadataSchema = z.object({
  "claude-code": z.object({ sessionId: z.string(), costUsd: z.number(), durationMs: z.number(), numTurns: z.number() }).partial().optional(),
  codex: z.object({ threadId: z.string(), turnId: z.string() }).partial().optional(),
});

export const metadataSchema = z.object({
  /** A prompt's: when the host took it (ms since the epoch, host clock). */
  createdAt: z.number().optional(),
  /** A reply's: the model its turn ran with (chosen, else reported) and its permission mode. */
  model: z.string().optional(),
  permissionMode: z.string().optional(),
    usage: usageSchema.optional(),
  /** A finished reply's: cost in US dollars, where the agent says (Claude Code). */
  costUsd: z.number().optional(),
  /** A finished reply's: prompt to end in ms, approvals included. */
  durationMs: z.number().optional(),
    providerMetadata: providerMetadataSchema.optional(),
});

/**
 * A subagent's run: one `data-subagent` part per run, its `id` the tool call that started it, replaced in place as the
 * run goes. Its steps are the reply's own parts, marked with that call as parent (`parentOf`). Times are ms, host clock.
 */
const subagentSchema = z.object({
  /** Claude's `description`, Codex's agent path or nickname. */
  description: z.string().optional(),
  /** Claude's `subagent_type`, Codex's role. */
  agentType: z.string().optional(),
  prompt: z.string().optional(),
  model: z.string().optional(),
  /** `stopped`: interrupted, or its turn ended under it. */
  status: z.enum(["running", "done", "failed", "stopped"]),
  /** Runs on after its tool call returned (Claude's background agents). */
  background: z.boolean().optional(),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  /** Progress line while it runs (Claude's `task_progress`). */
  summary: z.string().optional(),
  result: z.string().optional(),
  error: z.string().optional(),
  usage: z.object({ totalTokens: count, toolUses: count, durationMs: count }).optional(),
});

export const dataSchemas = {
  "file-change": z.object({ event: z.enum(["create", "modify", "delete"]), path: z.string() }),
  subagent: subagentSchema,
  /** A mid-turn message the agent has not taken in yet; a `steering-message` part with its id follows once it has. */
  steer: z.object({ text: z.string() }),
};

export type AgentMetadata = z.infer<typeof metadataSchema>;
type AgentData = InferUIDataParts<typeof dataSchemas>;
export type AgentMessage = UIMessage<AgentMetadata, AgentData, AgentTools>;
export type AgentChunk = UIMessageChunk<AgentMetadata, AgentData>;
export type AgentPart = AgentMessage["parts"][number];
export type ToolPart = ToolUIPart<AgentTools> | DynamicToolUIPart;
export type Subagent = z.infer<typeof subagentSchema>;
/** A run whose turn ended while it ran is `background` (it may go on) or `stopped`. */
export type SubagentStatus = Subagent["status"] | "background";

/** How a subagent's step names its parent, in a tool part's `callProviderMetadata` or a text/reasoning part's `providerMetadata`. */
type Nested = { koi: { parentToolCallId: string } };
export const nested = (parentToolCallId: string): Nested => ({ koi: { parentToolCallId } });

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

/** A run's record's status, else its call's; one still running after its turn ended is `background` or `stopped`. */
export function statusOf(run: SubagentRun, live: boolean): SubagentStatus {
  const status: Subagent["status"] =
    run.info?.status ??
    (run.call?.state === "output-error" || run.call?.state === "output-denied" ? "failed" : run.call?.state === "output-available" ? "done" : "running");
  if (status !== "running" || live) return status;
  return run.info?.background ? "background" : "stopped";
}
