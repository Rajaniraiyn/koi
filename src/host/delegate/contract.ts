// The delegation tools' schemas, descriptions and annotations, derived field by field from T3 Code's contract
// (`packages/contracts/src/orchestratorMcp.ts`, `apps/server/src/mcp/toolkits/orchestrator/tools.ts`, commit
// 2ec1392f1a96e0b652fb5ab7b2dad52cd4443443). Text, enums, lengths, nullability and strictness are T3's; what Koi cannot
// do end to end is commented out where it would be, with why and when to enable it, so the exposed schema is only what
// works. `t3-contract.snapshot.json` pins the JSON Schema this produces; `t3.ts` maps T3's words to Koi's.
import { z } from "zod";
import type { ToolAnnotations } from "../tools";

/** T3's `TrimmedNonEmptyString`. */
const trimmed = z.string().trim().min(1);
/** T3's `NodeId`, `ThreadId` and `RunId`: ids are trimmed, non-empty strings. */
const id = trimmed;

/** T3's `OrchestratorMcpClientRequestId`: at most 256 characters, with paired Unicode surrogates only. */
const clientRequestId = trimmed.max(256)
  .refine((value) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value), "clientRequestId must contain valid paired Unicode surrogates.")
  .describe("Reuse it to retry the same call. A new call gets a new key.");

/** T3's provider driver kinds that Koi runs; `t3.ts` maps each to a harness. */
export const driverKinds = ["claudeAgent", "codex", "opencode"] as const;
export type DriverKind = (typeof driverKinds)[number];

/** T3's `RuntimeMode` as Koi honours it; `t3.ts` maps each to an access rung. */
export const runtimeModes = [
  "approval-required", "auto-accept-edits",
  // TODO(t3-parity): runtimeMode "auto" — not implemented: Koi has no rung between auto-accept-edits and full for it; enable when a harness mode that auto-approves by classifier (Claude `auto`) gets its own rung.
  "full-access",
] as const;

/** `ProviderRequestKind`. */
export const requestKinds = ["command", "file-read", "file-change", "mcp-elicitation", "permission"] as const;
export const taskStatuses = [
  // TODO(t3-parity): status "unreachable" — not in T3's statuses: a child whose machine is out of reach reads "running" with a `next` that says so (and no pending question or approval, which may be settled by now); enable when T3 names a status for a child that cannot be read.
  // TODO(t3-parity): status "queued" — not implemented: Koi answers "starting" until the child's machine took the task; enable when a task can wait in a queue on a busy machine.
  "starting", "running", "waiting", "completed", "failed", "cancelled", "interrupted",
] as const;
export const terminalStatuses = ["completed", "failed", "cancelled", "interrupted"] as const;

// TODO(t3-parity): target as JSON text — not implemented: some providers send the object as a JSON string (T3's `fromJsonString` union); Koi accepts the object only, so no second shape is half-supported; enable when a Koi harness is seen sending it.
const target = z.strictObject({
  providerInstanceId: z.string().trim().min(1).max(64).regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/).optional().describe("Provider instance id from `orchestrator_capabilities`."),
  driverKind: z.enum(driverKinds).optional().describe("Prefer `providerInstanceId`."),
  model: trimmed.optional(),
  // TODO(t3-parity): target.options — not implemented: the task request has no option field, and Koi's harness options (`setHarnessOption`) have ids and values that differ per harness and are not listed per model by `orchestrator_capabilities`; enable when a child's options travel in `TaskRequest` and capabilities list them per model.
  environmentId: trimmed.optional().describe("Linked environment to run in. Provider and model default to yours; others come from `orchestrator_capabilities` with this `environmentId`."),
  projectId: trimmed.optional().describe("With `environmentId`: its project to run in. Default: the one with this project's repository."),
});

export const delegateTaskInput = z.strictObject({
  task: trimmed.max(120_000),
  target: target.optional(),
  title: trimmed.max(512).optional(),
  // TODO(t3-parity): role — not implemented: Koi stores and shows no role on the run record; enable when the ledger keeps it and the delegated run row labels it. Values: implementation, research, review, design, test, general.
  isolation: z.enum(["shared", "worktree"]).optional().describe("'shared' (default): parent checkout. 'worktree': new prepared checkout from the parent commit, for a separate checkout or PR per child. Uncommitted edits stay out."),
  mode: z.enum(["async", "wait"]).optional().describe("Default 'async'. 'wait' only if this turn needs the result. A question or approval ends the wait."),
  timeoutMs: z.number().finite().optional().describe("Mode 'wait' only. At most 45 s. A timeout does not cancel the child."),
  clientRequestId: clientRequestId.optional(),
  runtimeMode: z.enum(["inherit", ...runtimeModes]).optional().describe("Omit unless the user asks for a supervised child. Narrow modes pause for human approval, not read-only. Above yours is rejected."),
  // TODO(t3-parity): interactionMode — not implemented: only "default" works (Koi harnesses expose plan as a permission mode with no shared meaning across harnesses and ACP agents); enable when `plan` maps to a plan mode on every harness that offers one and capabilities say which.
});
export type DelegateTaskInput = z.infer<typeof delegateTaskInput>;

export const taskStatusInput = z.strictObject({ taskId: id });

export const taskCancelInput = z.strictObject({
  taskId: id,
  reason: z.string().max(2_000).optional(),
  clientRequestId: clientRequestId.optional(),
});

export const capabilitiesInput = z.strictObject({
  environmentId: trimmed.optional().describe("Linked environment to act in. Omit for this one. Ids are then that environment's."),
  search: trimmed.max(200).optional().describe("Match model ids and labels. Replaces the short list."),
});

const nullable = <T extends z.ZodType>(schema: T) => schema.nullable();

export const delegateTaskResult = z.strictObject({
  taskId: id,
  /** Null for a task that runs in a linked environment; see `remoteChild`. */
  childThreadId: nullable(id),
  /** The linked environment and thread a remote task runs as. */
  remoteChild: z.strictObject({ environmentId: id, threadId: id, label: z.string() }).optional(),
  link: z.string().optional(),
  // TODO(t3-parity): childRunId — always null: Koi has no run ids for a child's turns (a child is one session); enable when the child's reply message id is read back by the follower.
  childRunId: nullable(id),
  // TODO(t3-parity): childNodeId — is the task id: Koi's task is one node (the delegated run record); T3 requires the field, and a separate node id exists only in its run graph.
  childNodeId: id,
  status: z.enum(taskStatuses).describe("starting means the child's provider has not started its turn yet, so no work has begun."),
  // TODO(t3-parity): workState "waiting_for_children" — not implemented: a child never delegates (depth 1), so it never waits for children; enable when depth > 1 is allowed.
  workState: z.enum(["working", "result_available"]),
  // TODO(t3-parity): hasPendingChildRuns — always false: the child cannot hold queued or delegated runs of its own; enable with depth > 1.
  hasPendingChildRuns: z.boolean(),
  latestTerminalRunId: nullable(id),
  latestTerminalStatus: nullable(z.enum(terminalStatuses)),
  latestTerminalSummary: nullable(z.string()),
  // TODO(t3-parity): *ContextTransferId — always null: Koi has no context transfers between threads.
  latestTerminalResultContextTransferId: nullable(id),
  providerInstanceId: z.string(),
  model: nullable(z.string()),
  // TODO(t3-parity): executedModel, options — omitted (T3 marks them optional): Koi does not read back the model a harness ran or the options it applied.
  summary: nullable(z.string()),
  resultContextTransferId: nullable(id),
  // TODO(t3-parity): hasPendingQuestion description — T3 says to answer via `t3_pending_request`, which Koi does not offer (a model never answers a child's question); the user answers it on the child's session.
  hasPendingQuestion: z.boolean().describe("A question blocks the child and ends a wait. The user answers it on the child's session."),
  pendingApproval: z.strictObject({ requestId: id, kind: z.enum(requestKinds), runId: id }).nullable().describe("Oldest pending approval, or null. Ends a wait. Grants no approval rights."),
  waitTimedOut: z.boolean().describe("True only on the timed-out wait call. The child keeps running."),
  next: z.string().optional(),
});
export type DelegateTaskResult = z.infer<typeof delegateTaskResult>;

export const taskCancelResult = z.strictObject({ taskId: id, status: z.enum(["cancel_requested", ...terminalStatuses]) });

const providerCapability = z.strictObject({
  providerInstanceId: z.string(),
  driverKind: z.enum(driverKinds),
  displayName: nullable(z.string()),
  models: z.array(z.strictObject({
    id: z.string(),
    /** Omitted when it only restates the id. */
    label: z.string().optional(),
    // TODO(t3-parity): models[].options, favorite — omitted (optional in T3): no per-model options (see target.options) and no favorites.
  })),
  /** Models left out of `models`: unlisted visible models, or matches past the cap with `search`. */
  omittedModels: z.number().int().nonnegative().optional(),
  runtimeModes: z.array(z.enum(runtimeModes)).optional(),
  canRunChildTask: z.boolean(),
  canRunCrossProviderChildTask: z.boolean(),
  constraints: z.array(z.string()),
});
export type ProviderCapability = z.infer<typeof providerCapability>;

export const capabilitiesResult = z.strictObject({
  parentThreadId: nullable(id),
  inheritedProviderInstanceId: nullable(z.string()),
  inheritedModel: nullable(z.string()),
  // TODO(t3-parity): inheritedOptions — omitted (optional in T3): see target.options.
  runtimeMode: z.enum(runtimeModes),
  // TODO(t3-parity): interactionMode "plan" — not implemented (see delegate_task.interactionMode): always "default".
  interactionMode: z.literal("default"),
  providers: z.array(providerCapability),
  features: z.strictObject({
    appOwnedSubagents: z.boolean(), asyncPolling: z.boolean(), cancellation: z.boolean(), batchThreadCreation: z.boolean(),
    threadManagement: z.boolean(), incrementalThreadRead: z.boolean(), scheduledTasks: z.boolean(), maxBatchThreads: z.number(),
  }),
  // TODO(t3-parity): the fields below are Koi's, not T3's: T3 lists linked environments with `t3_environment_links` and its projects with `t3_thread_list`, tools Koi does not offer (one set of four tools); folded in here so the model never needs another. Reconsider if the user confirms more tools.
  environmentId: z.string(),
  environments: z.array(z.strictObject({
    environmentId: z.string(), label: z.string(), this: z.literal(true).optional(), os: z.string().optional(),
    status: z.enum(["reachable", "unreachable"]), delegation: z.enum(["always", "enabled", "disabled"]), access: z.enum(runtimeModes).optional(),
  })),
  workspaces: z.array(z.strictObject({ path: z.string(), name: z.string(), current: z.literal(true).optional() })),
  unavailable: z.array(z.string()),
  next: z.string(),
});
export type CapabilitiesResult = z.infer<typeof capabilitiesResult>;

/** T3's tool metadata: title and MCP behavior hints (`Tool.Title`, `Readonly`, `Destructive`, `Idempotent`, `OpenWorld`), exactly the ones T3 sets. */
export type ToolHints = Required<Pick<ToolAnnotations, "title">> & ToolAnnotations;

/**
 * TODO(t3-parity): T3 also hides delegate_task, task_status and task_cancel from MCP clients outside its own threads
 * (`McpInvocationContext.hiddenFromOutsideClients`). Koi has no outside clients: every MCP server it hosts is bound to one
 * session by token, so there is nothing to hide from; reconsider if Koi ever serves tools to a client that is not a session.
 */
export const toolHints = {
  orchestrator_capabilities: { title: "Get orchestration capabilities", readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  delegate_task: { title: "Delegate a child task", destructiveHint: true, openWorldHint: true },
  task_status: { title: "Get delegated task status", readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  task_cancel: { title: "Cancel delegated task", destructiveHint: true },
} as const satisfies Record<string, ToolHints>;

// TODO(t3-parity): descriptions below are T3's, trimmed of what Koi does not do. orchestrator_capabilities drops "options"; task_status drops the `waiting_for_children` sentence; task_cancel drops "its delegates, and its PR watches" and "queued turns" (Koi stops the child's running turn and has no PR watches). Restore each with its feature.
export const toolDescriptions = {
  orchestrator_capabilities: "List providers, models, and runtime modes for `delegate_task`. Short list. `search` finds others. Any catalog model works.",
  delegate_task: "Start one child agent with only `task`. No parent history. Separate checkout or PR per child: `isolation:'worktree'`. Keep `taskId` for `task_status` and `task_cancel`. No secrets in `task`.",
  task_status: "Read one delegated task you started. Do not call it on a running task before its completion wakes you. `workState`: working, result_available. `summary`: final result. Reading it marks it delivered.",
  task_cancel: "Stop one delegated task by `taskId`. Stops its running turn, retried while its machine is out of reach. A finished task keeps its result.",
} as const satisfies Record<keyof typeof toolHints, string>;

/** T3's `ORCHESTRATOR_MCP_RUNNING_TASK_NEXT`, with "session" for its "thread". */
export const runningTaskNext = "Completion wakes this session. Do not wait on it or poll it. Continue other work, and end your turn when none is left.";
