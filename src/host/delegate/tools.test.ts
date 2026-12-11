import { expect, test } from "nsh/test";
import { targetOfLink } from "../../lib/session-link";
import { claudeHostTools } from "../../harness/claude-host-tools";
import { codexToolSpec } from "../../harness/codex-host-tools";
import { toolSpecs } from "../tools";
import { codeOf } from "./protocol";
import { matchOne } from "./resolve";
import committed from "./t3-contract.snapshot.json";
import { contractSnapshot, stubDelegation } from "./testing";
import { delegateTaskInput, runningTaskNext, taskCancelInput, taskStatusInput, threadSendInput } from "./contract";
import { delegationInstructions, delegationTools, present } from "./tools";

test("a delegated session's call is refused by the handler itself, whatever tools it was given", async () => {
  const delegation = stubDelegation(["child"]);
  const error = await delegation.delegate("child", "call-1", { task: "again" }).catch((failure) => failure);
  expect(codeOf(error)).toBe("delegation_depth_exceeded");
  expect(error.message).toContain("Next:");
});

test("no machine named is said, with the ones there are and this one to use", async () => {
  const error = await stubDelegation().delegate("s", "call-1", { task: "x", machine: "Nowhere" }).catch((failure) => failure);
  expect(codeOf(error)).toBe("machine_not_found");
  expect(error.message).toContain("Me (this machine)");
  expect(error.message).toContain("omit `target.environmentId`");
});

test("the tools are exactly T3 Code's contract: the committed snapshot (t3-contract.snapshot.json) is what they expose", async () => {
  const snapshot = await contractSnapshot();
  // On a difference, `JSON.stringify(snapshot, null, 2)` is the new file: review the diff against T3's orchestratorMcp.ts and commit it.
  expect(snapshot).toEqual(committed);
  expect(Object.keys(snapshot)).toEqual(["orchestrator_capabilities", "delegate_task", "task_status", "task_cancel", "thread_send"]);
  const specs = await toolSpecs(delegationTools(stubDelegation(), "s"));
  // Codex registers them as dynamic tools with the same schema; Claude serves them from its in-process MCP server.
  expect(specs.map((spec) => codexToolSpec(spec))).toEqual(specs.map((spec) => ({ type: "function", name: spec.name, description: spec.description, inputSchema: spec.inputSchema })));
  expect(Object.keys(claudeHostTools(() => undefined).server(specs))).toEqual(["koi"]);
});

test("nothing an agent or the user reads names T3: tool names, titles, descriptions, field text and the instructions", async () => {
  expect(JSON.stringify(await contractSnapshot())).not.toMatch(/t3/i);
  for (const agent of ["claude-code", "codex", "opencode", undefined]) expect(delegationInstructions(agent)).not.toMatch(/t3/i);
});

test("every tool carries T3's annotations to the adapters, and only the hints T3 sets", async () => {
  const specs = await toolSpecs(delegationTools(stubDelegation(), "s"));
  expect(Object.fromEntries(specs.map((spec) => [spec.name, spec.annotations]))).toEqual({
    orchestrator_capabilities: { title: "Get orchestration capabilities", readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    delegate_task: { title: "Delegate a child task", destructiveHint: true, openWorldHint: true },
    task_status: { title: "Get delegated task status", readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    task_cancel: { title: "Cancel delegated task", destructiveHint: true },
    thread_send: { title: "Send to a thread", destructiveHint: true, openWorldHint: true },
  });
  const served = claudeHostTools(() => undefined).server(specs).koi;
  expect(served.instance).toBeDefined();
});

test("the input schemas are strict: an unknown key, a value Koi does not honour, or a bad id is refused", () => {
  const input = delegateTaskInput;
  expect(input.safeParse({ task: "x" }).success).toBe(true);
  expect(input.safeParse({ task: "x", extra: 1 }).success).toBe(false);
  expect(input.safeParse({ task: "x", target: { extra: 1 } }).success).toBe(false);
  expect(input.safeParse({ task: " " }).success).toBe(false);
  expect(input.safeParse({ task: "x".repeat(120_001) }).success).toBe(false);
  expect(input.safeParse({ task: "x", clientRequestId: "\ud800" }).success).toBe(false);
  expect(input.safeParse({ task: "x", timeoutMs: Number.POSITIVE_INFINITY }).success).toBe(false);
  for (const runtimeMode of ["inherit", "approval-required", "auto-accept-edits", "full-access"]) expect(input.safeParse({ task: "x", runtimeMode }).success).toBe(true);
  // Not exposed: `auto`, Koi's own `read-only` and `full`, and the commented-out fields.
  for (const runtimeMode of ["auto", "read-only", "full"]) expect(input.safeParse({ task: "x", runtimeMode }).success).toBe(false);
  for (const extra of [{ role: "review" }, { interactionMode: "plan" }, { target: { options: [] } }, { target: { driverKind: "cursor" } }]) expect(input.safeParse({ task: "x", ...extra }).success).toBe(false);
  expect(input.safeParse({ task: "x", target: { driverKind: "claudeAgent", providerInstanceId: "claudeAgent", model: "m", environmentId: "e", projectId: "p" } }).success).toBe(true);
  expect(taskStatusInput.safeParse({ taskId: "t" }).success).toBe(true);
  expect(taskStatusInput.safeParse({ taskId: "" }).success).toBe(false);
  expect(taskCancelInput.safeParse({ taskId: "t", reason: "r".repeat(2001) }).success).toBe(false);
  expect(taskStatusInput.safeParse({ taskId: "t", textOffset: 4000 }).success).toBe(true);
  for (const textOffset of [-1, 1.5]) expect(taskStatusInput.safeParse({ taskId: "t", textOffset }).success).toBe(false);
  // The follow-up's fields Koi does not honour yet are commented out, so they are refused.
  expect(threadSendInput.safeParse({ threadId: "c", message: "m", mode: "steer", clientRequestId: "r" }).success).toBe(true);
  for (const extra of [{ mode: "restart" }, { freshContext: true }, { outputSchema: {} }]) expect(threadSendInput.safeParse({ threadId: "c", message: "m", ...extra }).success).toBe(false);
});

test("the instructions carry T3 Code's rules and Koi's native-or-delegate guidance, per harness, under Codex's 4,000 bytes", () => {
  for (const agent of ["claude-code", "codex", "opencode", undefined]) {
    const text = delegationInstructions(agent);
    expect(new TextEncoder().encode(text).length).toBeLessThan(4000);
    for (const rule of ["`orchestrator_capabilities` once per session", "Don't poll it", "`task_cancel`", "As a subagent or child, do the work yourself", "never a background native agent", "`Next:`"]) expect(text).toContain(rule);
  }
  expect(delegationInstructions("codex")).toContain("`spawn_agent`");
  expect(delegationInstructions("claude-code")).toContain("Claude `Agent`");
  expect(delegationInstructions("opencode")).toContain("your native subagent tool, if you have one");
});

test("a task reads as T3 Code's result: status, workState, pending question and approval, remote child, link, nulls", () => {
  const view = { taskId: "t", machine: { id: "m", name: "Studio", local: false }, childSession: "c", workspace: "/work", harness: "claude-code", model: "x" };
  expect(present({ ...view, status: "queued" })).toMatchObject({ status: "starting", workState: "working", childThreadId: null, hasPendingQuestion: false, pendingApproval: null, waitTimedOut: false, providerInstanceId: "claudeAgent", latestTerminalStatus: null });
  expect(present({ ...view, status: "blocked", blocked: { kind: "question" } })).toMatchObject({ status: "waiting", hasPendingQuestion: true, pendingApproval: null });
  expect(present({ ...view, status: "blocked", blocked: { kind: "approval", on: "Bash", request: { id: "ap1", run: "reply1" } } })).toMatchObject({ pendingApproval: { requestId: "ap1", kind: "command", runId: "reply1" } });
  const done = present({ ...view, status: "done", summary: "ok" });
  expect(done).toMatchObject({ status: "completed", workState: "result_available", summary: "ok", latestTerminalStatus: "completed", latestTerminalSummary: "ok", childNodeId: "t", childRunId: null, hasPendingChildRuns: false, remoteChild: { environmentId: "m", threadId: "c", label: "Studio" } });
  expect(targetOfLink(done.link ?? "")).toEqual({ host: "m", session: "c", workspace: "/work" });
  expect(present({ ...view, status: "stopped", cancelRequested: true })).toMatchObject({ status: "cancelled", latestTerminalStatus: "cancelled" });
  expect(present({ ...view, status: "stopped" })).toMatchObject({ status: "interrupted" });
  expect(present({ ...view, status: "failed", summary: "no" })).toMatchObject({ status: "failed", workState: "result_available" });
  const local = present({ ...view, machine: { id: "m", name: "Me", local: true }, status: "running", next: runningTaskNext });
  expect(local).toMatchObject({ childThreadId: "c", status: "running", next: runningTaskNext });
  expect(local.remoteChild).toBeUndefined();
  expect(present({ taskId: "t", machine: view.machine, status: "queued" }).link).toBeUndefined();
});

test("a model or harness is named by its id, label, or a unique part of either", () => {
  const models = [{ id: "claude-haiku-4-5", label: "Haiku 4.5" }, { id: "claude-sonnet-4-5", label: "Sonnet 4.5" }, { id: "sonnet", label: "Sonnet" }, { id: "gpt-6-luna" }, { id: "gpt-6-terra" }];
  expect(matchOne(models, "haiku")).toEqual({ found: models[0] });
  expect(matchOne(models, "Haiku 4.5")).toEqual({ found: models[0] });
  expect(matchOne(models, "sonnet")).toEqual({ found: models[2] });
  expect(matchOne(models, "gpt-6-lu")).toEqual({ found: models[3] });
  expect(matchOne(models, "gpt6luna")).toEqual({ found: models[3] });
  expect(matchOne(models, "gpt-6")).toEqual({ matches: [models[3], models[4]] });
  expect(matchOne(models, "opus")).toEqual({ matches: [] });
  expect(matchOne(models, " ")).toEqual({ matches: [] });
});
