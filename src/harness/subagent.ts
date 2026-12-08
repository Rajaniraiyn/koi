// A subagent's run as the harnesses report it, and how its steps name their parent.
import { z } from "zod";

const count = z.number().optional();

/**
 * A subagent's run: one `data-subagent` part per run, its `id` the tool call that started it, replaced in place as the
 * run goes. Runs form a tree of any depth: `parentRunId` is the run whose agent started this one. Its steps are the
 * reply's own parts, each marked with the one run it belongs to (`parentOf`). Times are ms, host clock.
 */
export const subagentSchema = z.object({
  /**
   * The run (a subagent's) whose agent started this one, as the adapter read it from the harness's own ancestry (Claude's
   * `parent_tool_use_id`, Codex's spawning thread). Absent: the main agent started it. Set once, never changed.
   */
  parentRunId: z.string().optional(),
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
  usage: z.object({ totalTokens: count, toolUses: count, durationMs: count, costUsd: count }).optional(),
  /** `delegated`: the run is a session on another machine (`remote`); absent: the agent's own subagent. */
  origin: z.enum(["native", "delegated"]).optional(),
  /** Where a delegated run is: its host, the child session there (none until the machine took the task) and the machine's name and OS as it said. Its transcript lives only there. */
  remote: z.object({ hostId: z.string(), machineName: z.string(), os: z.string().optional(), sessionId: z.string().optional() }).optional(),
  /** What a delegated child waits on the user for, on its machine. */
  blocked: z.enum(["question", "approval"]).optional().catch(undefined),
  /** A delegated run's link to its machine, as last seen: `reconnecting` while it is retried, `offline` once given up. */
  // A word an older or newer host uses that this one does not know reads as none: the run keeps its record, never loses it.
  link: z.enum(["reconnecting", "offline"]).optional().catch(undefined),
});

export type Subagent = z.infer<typeof subagentSchema>;

/** How a subagent's step names the run it belongs to (its `id`), in a tool part's `callProviderMetadata` or a text/reasoning part's `providerMetadata`. */
export type Nested = { koi: { parentToolCallId: string } };
export const nested = (parentToolCallId: string): Nested => ({ koi: { parentToolCallId } });

const given = (input: unknown, key: string) => {
  const value: unknown = typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
};

/**
 * A run's name and type, in the one order every surface (a card, a panel, the launcher, a wake's line, the prompt that
 * wakes the agent) reads them: what it was asked to do, in the words its record gave, else those of the call that started
 * it (`input`, where one is known). The host names a run from its record alone and a view from the record and the call:
 * the same words wherever both say them.
 */
export function runName(info?: Pick<Subagent, "description" | "agentType" | "prompt">, input?: unknown) {
  const type = info?.agentType ?? given(input, "subagent_type");
  const title = info?.description ?? given(input, "description") ?? given(input, "agentPath") ?? info?.prompt?.split("\n", 1)[0] ?? given(input, "prompt")?.split("\n", 1)[0] ?? type ?? "Subagent";
  return { title, type };
}

/** How long a run took, as its record says: its own times, else what the agent reported of its time. Ms, none when nothing says. */
export const runMs = (info?: { startedAt?: number; endedAt?: number; usage?: { durationMs?: number } }) =>
  info?.endedAt !== undefined && info.startedAt !== undefined ? Math.max(0, info.endedAt - info.startedAt) : info?.usage?.durationMs;
