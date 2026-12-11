// What two machines say to each other to delegate a task: the target's `startTask` request and answer, and the profile a
// delegating machine reads to choose a machine, workspace and agent. Both sides parse the same schemas.
import { z } from "zod";
import { type Access, accessSchema } from "../../harness/access";
import { type Checkout, checkoutSchema } from "../worktree";

export const taskRequestSchema = z.object({
  /** Makes the call idempotent: the same id returns the session the first call started. */
  clientRequestId: z.string().min(1),
  /** A workspace path on the target machine; it must be one the machine keeps. */
  workspace: z.string().min(1),
  agent: z.string().optional(),
  model: z.string().optional(),
  /** The widest the child's permission mode may be: the target picks its agent's widest mode within it. */
  access: accessSchema,
  prompt: z.string().min(1),
  /** `worktree`: the target makes a branch and worktree from its checkout's HEAD and runs the child there; `shared` (default) runs in `workspace`. */
  isolation: z.enum(["shared", "worktree"]).optional(),
  title: z.string().optional(),
  /** Who delegated: the machine's name and the session there, for the child's header. */
  from: z.object({ machine: z.string(), session: z.string(), host: z.string().optional(), agent: z.string().optional(), model: z.string().optional() }),
});
export type TaskRequest = z.infer<typeof taskRequestSchema>;

/** The child session the target started: its agent, model and the permission mode it runs in. */
export type TaskStart = { session: string; agent: string; model?: string; mode: string; access: Access; startedAt: number;
  /** The isolated checkout the child runs in, when the request asked for one. */
  checkout?: Checkout;
};

export type TaskProfile = {
  os?: string;
  /** The isolations the machine can prepare besides the shared checkout; absent from a machine that predates them. */
  isolation?: "worktree"[];
  workspaces: { path: string; name: string; /** `host/owner/name` of its Git remote (`identity.ts`). */ identity?: string }[];
  agents: {
    agent: string; label: string; installed: boolean; signedIn?: boolean; model?: string; models: { id: string; label: string; isDefault?: boolean }[];
    /** The access rungs the agent's permission modes offer (`harness/access.ts`); absent from a machine that predates it. */
    access?: Access[];
    /** What the agent's harness says a delegating agent should know (`Harness.constraints`); absent from a machine that predates it. */
    constraints?: string[];
  }[];
};

/** Why delegation was refused or failed; the code leads the message so it survives the wire. */
export const delegationCodes = [
  "delegation_disabled",
  "runtime_mode_escalation_denied",
  "delegation_depth_exceeded",
  "no_mode_within_cap",
  "workspace_not_found",
  "workspace_ambiguous",
  "machine_not_found",
  "machine_unreachable",
  "unknown_agent",
  "unknown_model",
  "unsupported_option",
  "isolation_unavailable",
  "task_not_found",
  /** T3's: the thread takes no message now (a question or approval blocks it, or it is being stopped). */
  "thread_not_sendable",
  "invalid_request",
] as const;
export type DelegationCode = (typeof delegationCodes)[number];

/**
 * A refusal or failure. Every one says what happened and what to do next (`next`), so a model that reads it is never at
 * a dead end: the text is `<code>: <message> Next: <next>`.
 */
export class DelegationError extends Error {
  constructor(readonly code: DelegationCode, message: string, readonly next: string) {
    super(`${code}: ${message} Next: ${next}`);
    this.name = "DelegationError";
  }
}

/** The code a thrown error carries, also once it crossed the wire as text. */
export const codeOf = (error: unknown): DelegationCode | undefined =>
  error instanceof Error ? delegationCodes.find((code) => error.message.startsWith(`${code}: `)) : undefined;
