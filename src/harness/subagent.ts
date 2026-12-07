// A subagent's run as the harnesses report it, and how its steps name their parent.
import { z } from "zod";

const count = z.number().optional();

/**
 * A subagent's run: one `data-subagent` part per run, its `id` the tool call that started it, replaced in place as the
 * run goes. Its steps are the reply's own parts, marked with that call as parent (`parentOf`). Times are ms, host clock.
 */
export const subagentSchema = z.object({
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

export type Subagent = z.infer<typeof subagentSchema>;

/** How a subagent's step names its parent, in a tool part's `callProviderMetadata` or a text/reasoning part's `providerMetadata`. */
export type Nested = { koi: { parentToolCallId: string } };
export const nested = (parentToolCallId: string): Nested => ({ koi: { parentToolCallId } });
