// The chat's message type: the AI SDK's `UIMessage`, typed with every agent's
// tools (so the UI renders each `tool-<name>` part with its native input and
// output), its metadata and its data parts. The schemas check what a mirror
// receives from the network.
import type { DynamicToolUIPart, InferUIDataParts, InferUITools, ToolUIPart, UIMessage, UIMessageChunk } from "ai";
import { z } from "zod";
import type { claudeCodeTools } from "../harness/claude-code";
import type { codexTools } from "../harness/codex";

/** Two tool sets as one: a name both declare (a common tool) takes either's types. */
type Union<A, B> = { [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never) };

export type AgentTools = Union<InferUITools<typeof claudeCodeTools>, InferUITools<typeof codexTools>>;

const count = z.number().optional();

/** A turn's tokens, in the AI SDK's `LanguageModelUsage` shape (what the agent does not report is left out). */
export const usageSchema = z.object({
  inputTokens: count,
  inputTokenDetails: z.object({ noCacheTokens: count, cacheReadTokens: count, cacheWriteTokens: count }).optional(),
  outputTokens: count,
  outputTokenDetails: z.object({ textTokens: count, reasoningTokens: count }).optional(),
  totalTokens: count,
});

/**
 * What each harness adds to a turn's `finish` (its `harnessMetadata`, the AI SDK's `providerMetadata` for harnesses),
 * keyed by agent, as the adapters report it (`ClaudeCodeFinishMetadata`, `CodexFinishMetadata`).
 */
export const providerMetadataSchema = z.object({
  "claude-code": z.object({ sessionId: z.string(), costUsd: z.number(), durationMs: z.number(), numTurns: z.number() }).partial().optional(),
  codex: z.object({ threadId: z.string(), turnId: z.string() }).partial().optional(),
});

export const metadataSchema = z.object({
  /** A prompt's: when the host took it (ms since the epoch, the host's clock), its turn's start, which every view counts from. */
  createdAt: z.number().optional(),
  /** A reply's: the model its turn ran with (the one chosen, else the one the agent reported), and its permission mode. */
  model: z.string().optional(),
  permissionMode: z.string().optional(),
  /** A finished reply's: the tokens its turn used, as the agent reports them. */
  usage: usageSchema.optional(),
  /** A finished reply's: what its turn cost in US dollars, where the agent says (Claude Code). */
  costUsd: z.number().optional(),
  /** A finished reply's: how long its turn took, from its prompt to its end (ms), approvals included. */
  durationMs: z.number().optional(),
  /** A finished reply's: what its harness reported beyond the usage. */
  providerMetadata: providerMetadataSchema.optional(),
});

/**
 * A subagent's run (Claude's Agent/Task tool, Codex's spawned agents), as the transport keeps it: one `data-subagent`
 * part a run, its `id` the tool call that started it, replaced in place as the run goes. Its steps are not in it: they
 * are the reply's own parts (tool calls, text, reasoning), marked with that call as their parent (`parentOf`), so they
 * stream, ask for approval and render as the main conversation's do. Times are the host's clock (ms since the epoch).
 */
export const subagentSchema = z.object({
  /** What it was asked to do, in a few words (Claude's `description`, Codex's agent path or nickname). */
  description: z.string().optional(),
  /** The kind of agent (Claude's `subagent_type`, Codex's role). */
  agentType: z.string().optional(),
  /** The task it was given in full. */
  prompt: z.string().optional(),
  model: z.string().optional(),
  /** `running` until it ends; `stopped`: interrupted, or its turn ended under it. */
  status: z.enum(["running", "done", "failed", "stopped"]),
  /** Runs on after its tool call returned (Claude's background agents): its end may come after its turn's. */
  background: z.boolean().optional(),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  /** A one-line progress summary, while it runs (Claude's `task_progress`). */
  summary: z.string().optional(),
  /** Its final report. */
  result: z.string().optional(),
  error: z.string().optional(),
  /** What it used, as the agent reports it. */
  usage: z.object({ totalTokens: count, toolUses: count, durationMs: count }).optional(),
});

export const dataSchemas = {
  "file-change": z.object({ event: z.enum(["create", "modify", "delete"]), path: z.string() }),
  subagent: subagentSchema,
  /** A message sent mid-turn that the agent has not taken in yet: once it has, a `steering-message` part with its id follows. */
  steer: z.object({ text: z.string() }),
};

export type AgentMetadata = z.infer<typeof metadataSchema>;
export type AgentUsage = z.infer<typeof usageSchema>;
export type AgentData = InferUIDataParts<typeof dataSchemas>;
export type AgentMessage = UIMessage<AgentMetadata, AgentData, AgentTools>;
export type AgentChunk = UIMessageChunk<AgentMetadata, AgentData>;
export type AgentPart = AgentMessage["parts"][number];
export type ToolPart = ToolUIPart<AgentTools> | DynamicToolUIPart;
export type Subagent = z.infer<typeof subagentSchema>;
/** A subagent's status, as a view shows it: a run whose turn ended while it ran is `background` (it may go on) or `stopped`. */
export type SubagentStatus = Subagent["status"] | "background";

/**
 * Where a subagent's step names its parent: `{ koi: { parentToolCallId } }`, in a tool part's `callProviderMetadata`
 * and a text or reasoning part's `providerMetadata` (from the harness's `providerMetadata` and `harnessMetadata`).
 */
export type Nested = { koi: { parentToolCallId: string } };
export const nested = (parentToolCallId: string): Nested => ({ koi: { parentToolCallId } });

/** The tool call of the subagent whose step `part` is; none: the main agent's own. */
export function parentOf(part: AgentPart): string | undefined {
  const metadata = "callProviderMetadata" in part ? part.callProviderMetadata : "providerMetadata" in part ? part.providerMetadata : undefined;
  const id = metadata?.koi?.parentToolCallId;
  return typeof id === "string" ? id : undefined;
}

/** A call that starts a subagent: Claude's Agent (once Task), Codex's spawned agent. */
export const startsSubagent = (part: AgentPart) => part.type === "tool-Agent" || part.type === "tool-spawnAgent" || (part.type === "dynamic-tool" && part.toolName === "Task");

/** A subagent's run as a view reads it: its call, its record, its steps (its own parts, in order), and the reply they are in. */
export type SubagentRun = { toolCallId: string; call?: ToolPart; info?: Subagent; steps: AgentPart[]; message: AgentMessage };

const isToolPart = (part: AgentPart): part is ToolPart => part.type === "dynamic-tool" || part.type.startsWith("tool-");

/** The run of the subagent `toolCallId` started, from the reply that holds it (the newest first). */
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

/** The subagents a reply started, in order, each with its run. */
export function subagentsIn(message: AgentMessage): SubagentRun[] {
  const ids = message.parts.flatMap((part) => (part.type === "data-subagent" && part.id ? [part.id] : isToolPart(part) && startsSubagent(part) ? [part.toolCallId] : []));
  return [...new Set(ids)].flatMap((id) => subagentRun([message], id) ?? []);
}

/** A run's tool calls. */
export const stepCalls = (run: SubagentRun) => run.steps.filter(isToolPart);

/** How a run stands: its record's status, else its call's; one still running once its turn ended is `background` or `stopped`. */
export function statusOf(run: SubagentRun, live: boolean): SubagentStatus {
  const status: Subagent["status"] =
    run.info?.status ??
    (run.call?.state === "output-error" || run.call?.state === "output-denied" ? "failed" : run.call?.state === "output-available" ? "done" : "running");
  if (status !== "running" || live) return status;
  return run.info?.background ? "background" : "stopped";
}
