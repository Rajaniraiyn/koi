// The tools an agent delegates with and the words that tell it when to: T3 Code's contract (`orchestrator_capabilities`,
// `delegate_task`, `task_status`, `task_cancel`, and `thread_send`, T3's `t3_thread_send`, to follow up a child), whose
// names, field text and result fields models are tuned on, with "environment" meaning a machine and "project" a
// workspace. Nothing an agent or the user reads names T3. Session-scoped and answered by one handler for every harness.
// The schemas are `contract.ts`, the mappings between T3's words and Koi's `t3.ts`. What T3 Code has and Koi does not is
// commented out in the contract and listed in docs/harness-tools.md; the exposed schema is only what works.
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { annotate } from "../tools";
import {
  capabilitiesInput, capabilitiesResult, type DelegateTaskInput, delegateTaskInput, type DelegateTaskResult, delegateTaskResult,
  taskCancelInput, taskCancelResult, taskStatusInput, threadSendInput, threadSendResult, toolDescriptions, toolHints,
} from "./contract";
import { DelegationError } from "./protocol";
import type { Delegation, TaskView } from "./service";
import { accessOfRuntimeMode, childLink, driverKindOf, requestKindOf } from "./t3";

/** A result as plain JSON: what the agent is told and the transcript shows. */
const plain = (value: unknown) => z.json().parse(JSON.parse(JSON.stringify(value)));

/** The tool each harness spawns a native subagent with, as its own docs name it. */
const nativeTool: Record<string, string> = { "claude-code": "Claude `Agent`, `run_in_background:false`", codex: "Codex `spawn_agent`, then wait" };

/**
 * What a session is told about delegating (T3 Code's `orchestrationInstructions`, one section under Codex's 4,000-byte
 * limit), plus when to use the harness's own subagent instead.
 */
export function delegationInstructions(agent?: string) {
  const native = agent && nativeTool[agent] ? `your native tool (${nativeTool[agent]})` : "your native subagent tool, if you have one";
  return `## Koi delegation

Ordinary coding tasks need no delegation tools.

- Subagents: use ${native} when the child uses your harness, a model it offers, this machine and no settings beyond yours. Use \`delegate_task\` for another harness's model (a Claude Haiku child from Codex, a Codex child from Claude), another machine, a task the user asked to delegate, or work that must run in the background. Background agent: \`delegate_task\`, never a background native agent.
- Call \`orchestrator_capabilities\` once per session, before the first \`delegate_task\`. Again only after an error or when the user names another machine, harness or model. Its \`environments\` always lists this machine; omit \`target.environmentId\` to run here, and omit \`target.providerInstanceId\` and \`target.model\` to inherit yours. A model id or a unique name such as "haiku" works. A harness or model unavailable: say so; never switch unasked or fall back to a shell CLI.
- In your reply, mention a child by its \`link\`, verbatim, never a plain title or bare id.
- Every new review or re-check is a new \`delegate_task\`, never a \`thread_send\`. Fix small review findings yourself. When told to proceed without a delegate, or to run fewer, \`task_cancel\` the extras.
- To continue a child with its context (more work, a correction), \`thread_send\` to its \`childThreadId\` (remote: \`remoteChild.threadId\` and \`environmentId\`). Its completion wakes you again.
- Follow a running task's \`next\`. Don't poll it (\`task_status\`, \`sleep\`, watchers). Completion wakes you. Stop a task you replace or no longer need with \`task_cancel\`.
- A child's questions and approvals go to the user, never to you. A child never does more than your own access allows.
- A failed call says what to do next in its \`Next:\` text: follow it; never repeat the call unchanged.
- As a subagent or child, do the work yourself. Start no delegates.`;
}

/** `delegate_task`'s fields as the service takes them: `target` flattened, T3's names mapped to Koi's (`t3.ts`). */
function requestOf({ task, target: at = {}, title, isolation, mode, timeoutMs, clientRequestId, runtimeMode }: DelegateTaskInput) {
  // Two names for the harness that disagree: neither is dropped for the other.
  if (at.providerInstanceId && at.driverKind && at.providerInstanceId !== at.driverKind) {
    throw new DelegationError("invalid_request", `\`target.providerInstanceId\` ("${at.providerInstanceId}") and \`target.driverKind\` ("${at.driverKind}") name different harnesses`, "pass only `target.providerInstanceId`, with an id from `orchestrator_capabilities`");
  }
  return {
    task, machine: at.environmentId, workspace: at.projectId,
    // The harness is named as T3 names it; the service resolves it against the machine's catalog and answers in T3's names.
    harness: at.providerInstanceId ?? at.driverKind, model: at.model,
    title, isolation, mode, timeoutMs, clientRequestId, runtimeMode: runtimeMode ? accessOfRuntimeMode(runtimeMode) : undefined,
  };
}

const terminalOf = (view: TaskView): DelegateTaskResult["latestTerminalStatus"] => {
  switch (view.status) {
    case "done": return "completed";
    case "failed": return "failed";
    case "stopped": return view.cancelRequested ? "cancelled" : "interrupted";
    default: return null;
  }
};

/** T3 Code's delegated-task status words for Koi's. */
const statusOf = (view: TaskView): DelegateTaskResult["status"] => {
  const terminal = terminalOf(view);
  if (terminal) return terminal;
  switch (view.status) {
    case "queued": return "starting";
    case "blocked": return "waiting";
    default: return "running";
  }
};

/** A task as the agent reads it: T3 Code's result (`contract.ts`), each field from what Koi has. */
export function present(view: TaskView): DelegateTaskResult {
  const terminal = terminalOf(view);
  const link = view.childSession && view.workspace ? childLink(view.machine.id, view.childSession, view.workspace) : undefined;
  const approval = view.blocked?.kind === "approval" ? view.blocked : undefined;
  return delegateTaskResult.parse({
    taskId: view.taskId,
    childThreadId: view.machine.local ? view.childSession ?? null : null,
    remoteChild: !view.machine.local && view.childSession ? { environmentId: view.machine.id, threadId: view.childSession, label: view.machine.name } : undefined,
    link,
    childRunId: null,
    childNodeId: view.taskId,
    status: statusOf(view),
    workState: terminal ? "result_available" : "working",
    hasPendingChildRuns: false,
    latestTerminalRunId: null,
    latestTerminalStatus: terminal,
    latestTerminalSummary: terminal ? view.summary ?? null : null,
    latestTerminalResultContextTransferId: null,
    providerInstanceId: view.harness ? driverKindOf(view.harness) : "",
    model: view.model ?? null,
    summary: view.summary ?? null,
    ...(view.page ? { textTruncated: view.page.truncated, nextTextOffset: view.page.next ?? null } : {}),
    resultContextTransferId: null,
    hasPendingQuestion: view.blocked?.kind === "question",
    pendingApproval: approval?.request ? { requestId: approval.request.id, kind: requestKindOf(approval.on ?? ""), runId: approval.request.run } : null,
    waitTimedOut: view.waitTimedOut ?? false,
    next: view.next,
  });
}

export function delegationTools(delegation: Delegation, session: string): ToolSet {
  return {
    orchestrator_capabilities: tool({
      description: toolDescriptions.orchestrator_capabilities,
      ...annotate(toolHints.orchestrator_capabilities.title, toolHints.orchestrator_capabilities),
      inputSchema: capabilitiesInput,
      outputSchema: capabilitiesResult,
      execute: async ({ environmentId, search }) => plain(capabilitiesResult.parse(await delegation.capabilities(session, { environmentId, search }))),
    }),
    delegate_task: tool({
      description: toolDescriptions.delegate_task,
      ...annotate(toolHints.delegate_task.title, toolHints.delegate_task),
      inputSchema: delegateTaskInput,
      outputSchema: delegateTaskResult,
      execute: async (input, { toolCallId }) => plain(present(await delegation.delegate(session, toolCallId, requestOf(input)))),
    }),
    task_status: tool({
      description: toolDescriptions.task_status,
      ...annotate(toolHints.task_status.title, toolHints.task_status),
      inputSchema: taskStatusInput,
      outputSchema: delegateTaskResult,
      execute: async ({ taskId, textOffset }) => plain(present(delegation.status(session, taskId, textOffset))),
    }),
    task_cancel: tool({
      description: toolDescriptions.task_cancel,
      ...annotate(toolHints.task_cancel.title, toolHints.task_cancel),
      inputSchema: taskCancelInput,
      outputSchema: taskCancelResult,
      execute: async ({ taskId, reason }) => {
        const view = delegation.cancel(session, taskId, reason);
        return plain(taskCancelResult.parse({ taskId, status: view.status === "cancelling" ? "cancel_requested" : terminalOf(view) ?? "cancel_requested" }));
      },
    }),
    thread_send: tool({
      description: toolDescriptions.thread_send,
      ...annotate(toolHints.thread_send.title, toolHints.thread_send),
      inputSchema: threadSendInput,
      outputSchema: threadSendResult,
      execute: async ({ environmentId, threadId, message, mode, clientRequestId }, { toolCallId }) => {
        const sent = await delegation.send(session, toolCallId, { thread: threadId, machine: environmentId, message, mode, clientRequestId });
        const task = present(sent.view);
        return plain(threadSendResult.parse({
          threadId, link: task.link, messageId: sent.messageId, runId: sent.runId, taskId: sent.view.taskId,
          status: sent.delivery === "queued" ? "queued" : task.status === "waiting" ? "waiting" : task.latestTerminalStatus ?? (task.status === "starting" ? "starting" : "running"),
          delivery: sent.delivery,
        }));
      },
    }),
    // TODO(t3-parity): not exposed yet; each needs what its schema's TODO in `contract.ts` says, then its entry here and in `contractSnapshot`.
    // thread_wait: tool({
    //   description: toolDescriptions.thread_wait,
    //   ...annotate(toolHints.thread_wait.title, toolHints.thread_wait),
    //   inputSchema: threadWaitInput,
    //   outputSchema: threadWaitResult,
    //   execute: async (input) => plain(threadWaitResult.parse(await delegation.wait(session, input))),
    // }),
    // thread_read: tool({
    //   description: toolDescriptions.thread_read,
    //   ...annotate(toolHints.thread_read.title, toolHints.thread_read),
    //   inputSchema: threadReadInput,
    //   outputSchema: threadReadResult,
    //   execute: async (input) => plain(threadReadResult.parse(await delegation.read(session, input))),
    // }),
    // pending_request: tool({
    //   description: toolDescriptions.pending_request,
    //   ...annotate(toolHints.pending_request.title, toolHints.pending_request),
    //   inputSchema: pendingRequestInput,
    //   outputSchema: pendingRequestResult,
    //   execute: async (input) => plain(pendingRequestResult.parse(await delegation.pendingRequest(session, input))),
    // }),
  };
}
