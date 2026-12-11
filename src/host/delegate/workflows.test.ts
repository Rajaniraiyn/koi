// How a parent agent uses the four orchestration tools in practice, end to end, on the real host: each test is one
// workflow T3 Code's agents run (its evals and `OrchestratorMcpService` tests: delegate and end the turn, `wait` with a
// timeout, one child per model, fan out then cancel the extras, review rounds as new delegates, a supervised child, a
// worktree per child, a child on another machine). The parent is a `caller` agent that calls the tool a prompt names; the
// children are the echo harness (which asks for approval, a question or fails on command) or a `caller` held by the test.
// Fake harnesses only; the worktree test makes a real Git repository under /var/tmp and removes it.
import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import type { Harness, HarnessModel } from "../../harness/define";
import { deferred } from "../../lib/deferred";
import { targetOfLink } from "../../lib/session-link";
import { sleep } from "../../lib/sleep";
import { echoHarnesses } from "../../sync/testing";
import { createHost, type LocalHost } from "..";
import { type AgentMessage, runIndex, wakeOf } from "../messages";
import { sessionStore } from "../session-store";
import { localSystem } from "../system";
import { fakeSystem } from "../testing";
import { capabilitiesResult, type DelegateTaskResult, delegateTaskResult, runningTaskNext, taskCancelResult } from "./contract";
import { waitLimit } from "./service";
import { caller, pair, remotesScript, runsOf, textOf, until } from "./testing";

const echo = echoHarnesses["claude-code"].harness;
const codex: HarnessModel[] = [{ id: "gpt-6-luna", label: "GPT-6 Luna", isDefault: true }, { id: "gpt-6-terra", label: "GPT-6 Terra" }];
/** More models than the short list shows, with the one a test searches for last. */
const catalog: HarnessModel[] = [...Array.from({ length: 10 }, (_, index) => ({ id: `claude-model-${index}`, label: `Model ${index}` })), { id: "claude-haiku-4-5", label: "Haiku 4.5" }];
/** The echo agent listing `models`: a Claude Code child that asks for approval, asks a question or fails on command. */
const echoWith = (models: HarnessModel[]): Harness => ({ ...echo, models: async () => models });

let machines = 0;

/** Prompts whose answers wait until the test opens them: a child that runs until told to end. */
function gates() {
  const held = new Map<string, ReturnType<typeof deferred<void>>>();
  return {
    hold: (prompt: string) => held.get(prompt)?.promise,
    close: (prompt: string) => void held.set(prompt, deferred<void>()),
    open: (prompt: string) => held.get(prompt)?.resolve(),
  };
}

/**
 * One machine on its own whose Codex agent is the parent (a `caller`; as a child it answers its prompt, once its gate is open)
 * and whose Claude Code agent is `claude`.
 */
async function machine(options: { /** The parent harness is not usable here: not installed. */ parentGone?: boolean; claude?: Harness; workspaces?: string[]; system?: ReturnType<typeof fakeSystem>["system"]; workspace?: string } = {}) {
  const n = ++machines;
  const gate = gates();
  const agent = caller(codex, gate.hold);
  const system = options.system ?? fakeSystem({ home: "/home/a", script: remotesScript({ "/a": "git@github.com:Me/Repo.git" }) }).system;
  const host = createHost(`workflow-${n}`, "Laptop", { codex: { harness: options.parentGone ? { ...agent.harness, health: async () => ({ installed: false, message: "missing" }) } : agent.harness }, "claude-code": { harness: options.claude ?? echoWith([{ id: "haiku", label: "Haiku" }]) } }, system, sessionStore(`workflow-${n}`, SessionStore.inMemory()), {
    hosts: () => [], poll: 10, quiet: 400, backoff: () => 10, startWait: 3000,
  });
  for (const workspace of options.workspaces ?? ["/a"]) await host.addWorkspace(workspace);
  return { host, agent, gate };
}

/** A parent session: a Codex session of `host`, asking before changes unless `mode` says otherwise. */
async function parentOf(host: LocalHost, options: { mode?: string; model?: string; workspace?: string } = {}) {
  const id = await host.createSession(options.workspace ?? "/a");
  await host.setAgent(id, "codex");
  if (options.model) await host.selectModel(id, { agent: "codex", model: options.model });
  if (options.mode) await host.setPermissionMode(id, options.mode);
  return id;
}

/** The tool call a `caller` agent makes for this prompt. */
const call = (tool: string, input: unknown = {}) => `call ${tool} ${JSON.stringify(input)}`;

type Used = ReturnType<typeof caller>;
/** A parent's tool use: the agent calls `tool`, and what it was answered is the tool's output, or the error's words. */
async function use(host: LocalHost, agent: Used, session: string, tool: string, input: unknown = {}) {
  const before = agent.results.length;
  const chat = host.chat(session);
  const messages = chat.messages.length;
  await host.send(session, call(tool, input));
  await until(() => agent.results.length > before && chat.status === "ready" && chat.messages.length >= messages + 2);
  const { output, isError } = agent.results[before];
  return { output, isError, text: typeof output === "string" ? output : JSON.stringify(output) };
}

/** `delegate_task` or `task_status`'s answer, read the way T3's contract has it. */
const taskOf = (used: { output: unknown; isError: boolean; text: string }): DelegateTaskResult => {
  expect(used.isError).toBe(false);
  return delegateTaskResult.parse(used.output);
};

/** The task's own view, from the service the tools call. */
/** The delegated run on the parent's reply that the task's child answers to (the task's record, as the transcript has it). */
const runOf = (host: LocalHost, task: DelegateTaskResult) => {
  const child = task.childThreadId ?? task.remoteChild?.threadId;
  return host.sessions().flatMap((session) => runsOf(host.chat(session.id).messages)).find((run) => run.remote?.sessionId === child);
};
/** What the task's record says now: its run's status, `blocked` while the child waits for the user, `unreachable` while its machine is out of reach. */
const stateOf = (host: LocalHost, task: DelegateTaskResult) => {
  const run = runOf(host, task);
  return run?.status === "running" ? (run.link === "offline" ? "unreachable" : run.blocked ? "blocked" : "running") : run?.status;
};
const childOf = (host: LocalHost, task: DelegateTaskResult) => host.sessions().find((session) => session.id === task.childThreadId);
const pendingQuestion = (host: LocalHost, child: string) => host.chat(child).messages.at(-1)?.parts.find((part) => part.type === "data-question" && part.data.status === "pending");
const settled = async (host: LocalHost, session: string) => {
  await sleep(150);
  await until(() => host.chat(session).status === "ready");
};

test("a parent delegates with no target: the child inherits its harness and model, runs async, and task_status reads it to the end", async () => {
  const { host, agent, gate } = await machine();
  const parent = await parentOf(host, { model: "gpt-6-luna" });
  gate.close("map the modules");
  const started = taskOf(await use(host, agent, parent, "delegate_task", { task: "map the modules", title: "Map", mode: "async" }));
  expect(started).toMatchObject({
    status: "running", workState: "working", providerInstanceId: "codex", model: "gpt-6-luna", hasPendingChildRuns: false, hasPendingQuestion: false,
    pendingApproval: null, waitTimedOut: false, latestTerminalStatus: null, latestTerminalSummary: null, childRunId: null,
  });
  expect(started.childNodeId).toBe(started.taskId);
  expect(started.next).toBe(runningTaskNext);
  expect(targetOfLink(started.link ?? "")).toMatchObject({ host: host.id, session: started.childThreadId });
  // The child is an ordinary session of this machine, on the parent's harness and model, in the parent's workspace.
  expect(childOf(host, started)).toMatchObject({ agent: "codex", model: "gpt-6-luna", workspace: "/a", title: "Map" });

  const running = taskOf(await use(host, agent, parent, "task_status", { taskId: started.taskId }));
  expect(running).toMatchObject({ taskId: started.taskId, status: "running", workState: "working", latestTerminalStatus: null });

  gate.open("map the modules");
  await until(() => stateOf(host, started) === "done");
  const done = taskOf(await use(host, agent, parent, "task_status", { taskId: started.taskId }));
  expect(done).toMatchObject({
    status: "completed", workState: "result_available", latestTerminalStatus: "completed", hasPendingQuestion: false, pendingApproval: null,
    summary: "caller: map the modules", latestTerminalSummary: "caller: map the modules",
  });
  // Nothing more to wait for: T3 sends no "do not poll" after the end.
  expect(done.next).toBeUndefined();
});

test("`wait` with a timeout returns the running task, never cancels it, and a later status reads the result; the wait is capped at 45 s", async () => {
  const { host, agent, gate } = await machine();
  const parent = await parentOf(host);
  gate.close("slow audit");
  const timedOut = taskOf(await use(host, agent, parent, "delegate_task", { task: "slow audit", mode: "wait", timeoutMs: 40 }));
  expect(timedOut).toMatchObject({ status: "running", workState: "working", waitTimedOut: true });
  expect(timedOut.next).toBe(runningTaskNext);
  const child = childOf(host, timedOut);
  expect(child?.status).not.toBe("ready");
  expect(stateOf(host, timedOut)).toBe("running");

  gate.open("slow audit");
  await until(() => stateOf(host, timedOut) === "done");
  const later = taskOf(await use(host, agent, parent, "task_status", { taskId: timedOut.taskId }));
  expect(later).toMatchObject({ status: "completed", waitTimedOut: false, summary: "caller: slow audit" });

  // A longer timeout than T3 allows is held to 45 s, and ends at once when the child ends.
  expect(waitLimit).toBe(45_000);
  const delays: number[] = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = Object.assign((...args: Parameters<typeof real>) => (delays.push(Number(args[1])), real(...args)), real);
  try {
    gate.close("long wait");
    const waiting = use(host, agent, parent, "delegate_task", { task: "long wait", mode: "wait", timeoutMs: 600_000 });
    await until(() => delays.includes(45_000));
    expect(delays.some((ms) => ms > 45_000 && ms < 600_000 + 1)).toBe(false);
    gate.open("long wait");
    expect(taskOf(await waiting)).toMatchObject({ status: "completed", waitTimedOut: false, summary: "caller: long wait" });
  } finally {
    globalThis.setTimeout = real;
  }
});

test("an explicit target: a model found only by `search`, a unique name, a harness by its driver kind, and every refusal carries a `Next:` hint", async () => {
  const { host, agent } = await machine({ claude: echoWith(catalog) });
  const parent = await parentOf(host);
  const listed = await use(host, agent, parent, "orchestrator_capabilities");
  const claudeOf = (output: unknown) => (output as { providers: { providerInstanceId: string; models: { id: string }[]; omittedModels?: number }[] }).providers.find((provider) => provider.providerInstanceId === "claudeAgent");
  // The short list is 8 models: the Haiku the user names is past it, and the list says how many it left out.
  expect(claudeOf(listed.output)?.models.map((model) => model.id)).not.toContain("claude-haiku-4-5");
  expect(claudeOf(listed.output)?.omittedModels).toBe(3);
  const found = await use(host, agent, parent, "orchestrator_capabilities", { search: "haiku" });
  expect(claudeOf(found.output)?.models).toEqual([{ id: "claude-haiku-4-5", label: "Haiku 4.5" }]);

  const chosen = taskOf(await use(host, agent, parent, "delegate_task", { task: "name it", target: { providerInstanceId: "claudeAgent", model: "claude-haiku-4-5" } }));
  expect(chosen).toMatchObject({ providerInstanceId: "claudeAgent", model: "claude-haiku-4-5" });
  expect(childOf(host, chosen)).toMatchObject({ agent: "claude-code", model: "claude-haiku-4-5" });
  // A unique part of a name resolves too, and the driver kind alone names the harness.
  const byName = taskOf(await use(host, agent, parent, "delegate_task", { task: "by name", target: { model: "haiku" } }));
  expect(byName).toMatchObject({ providerInstanceId: "claudeAgent", model: "claude-haiku-4-5" });
  const byDriver = taskOf(await use(host, agent, parent, "delegate_task", { task: "by driver", target: { driverKind: "codex", model: "gpt-6-terra" } }));
  expect(byDriver).toMatchObject({ providerInstanceId: "codex", model: "gpt-6-terra" });

  const sessions = host.sessions().length;
  // T3 answers every one of these as a refusal of the call (`invalid_request`); Koi names the cause in its own code, and never runs on the inherited default.
  const refused: [unknown, RegExp][] = [
    [{ providerInstanceId: "claudeAgent", model: "claude-opus-9" }, /unknown_model: Claude Code on this machine has no model "claude-opus-9".*Next: pass `target.model` as one of: claude-model-0/s],
    [{ model: "no-such-model" }, /unknown_model: No harness on this machine has a model "no-such-model".*Next: pass `target.model` as one of: claudeAgent: .*codex: /s],
    [{ providerInstanceId: "emacs" }, /unknown_agent: this machine has no usable harness "emacs".*Next: pass `target.providerInstanceId` as one of: claudeAgent \(Claude Code\), codex \(Codex\)/is],
    [{ providerInstanceId: "claudeAgent", driverKind: "codex" }, /invalid_request: .*name different harnesses.*Next: pass only `target.providerInstanceId`/s],
    [{ providerInstanceId: "codex", model: "gpt-6" }, /unknown_model: "gpt-6" matches several Codex models.*Next: pass `target.model` as one of: gpt-6-luna/s],
  ];
  for (const [target, expected] of refused) {
    const used = await use(host, agent, parent, "delegate_task", { task: "x", target });
    expect(used.isError).toBe(true);
    expect(used.text).toMatch(expected);
  }
  expect(host.sessions()).toHaveLength(sessions);
  // A refused call left no task behind: the same id is still unknown.
  expect((await use(host, agent, parent, "task_status", { taskId: "task-never" })).text).toMatch(/task_not_found.*Next: use a `taskId` that `delegate_task` returned in this session/s);
});

test("a fan-out: children run in parallel, one fails, one is cancelled, two finish, and the parent aggregates the statuses", async () => {
  const { host, agent } = await machine();
  const parent = await parentOf(host);
  const target = { providerInstanceId: "claudeAgent" };
  const tasks = {
    docs: taskOf(await use(host, agent, parent, "delegate_task", { task: "write the docs", title: "Docs", target })),
    tests: taskOf(await use(host, agent, parent, "delegate_task", { task: "write the tests", title: "Tests", target })),
    broken: taskOf(await use(host, agent, parent, "delegate_task", { task: "/fail", title: "Broken", target })),
    extra: taskOf(await use(host, agent, parent, "delegate_task", { task: "one review too many", title: "Extra", target })),
  };
  expect(new Set(Object.values(tasks).map((task) => task.taskId)).size).toBe(4);
  expect(new Set(Object.values(tasks).map((task) => task.childThreadId)).size).toBe(4);
  // Parallel: the two that wait for approval are both live children at once.
  await until(() => [tasks.docs, tasks.tests, tasks.extra].every((task) => childOf(host, task)?.waiting === true));

  // The parent drops the extra review.
  const cancelled = taskCancelResult.parse((await use(host, agent, parent, "task_cancel", { taskId: tasks.extra.taskId, reason: "one review is enough" })).output);
  expect(cancelled).toEqual({ taskId: tasks.extra.taskId, status: "cancel_requested" });
  await until(() => stateOf(host, tasks.extra) === "stopped");
  for (const task of [tasks.docs, tasks.tests]) await host.approve(task.childThreadId ?? "", "a", "allow");
  await until(() => [tasks.docs, tasks.tests, tasks.broken].every((task) => !["running", "blocked", "queued"].includes(stateOf(host, task) ?? "")));

  const read = async (task: DelegateTaskResult) => taskOf(await use(host, agent, parent, "task_status", { taskId: task.taskId }));
  const aggregate: Record<string, string> = {};
  for (const [name, task] of Object.entries(tasks)) aggregate[name] = (await read(task)).status;
  expect(aggregate).toEqual({ docs: "completed", tests: "completed", broken: "failed", extra: "cancelled" });
  const broken = await read(tasks.broken);
  expect(broken).toMatchObject({ workState: "result_available", latestTerminalStatus: "failed" });
  expect(broken.summary).toBe("The agent stopped with an error");
  expect(broken.next).toContain("Start a new `delegate_task` to retry");
  expect(await read(tasks.extra)).toMatchObject({ status: "cancelled", latestTerminalStatus: "cancelled", workState: "result_available" });
  expect((await read(tasks.docs)).summary).toContain("echo: write the docs");
  // The records on the parent's replies say the same, per task.
  expect(Object.fromEntries(runsOf(host.chat(parent).messages).map((run) => [run.description, run.status]))).toEqual({ Docs: "done", Tests: "done", Broken: "failed", Extra: "stopped" });

  // Cancelling a task that already ended changes nothing and answers how it ended; its result is still there.
  const again = taskCancelResult.parse((await use(host, agent, parent, "task_cancel", { taskId: tasks.docs.taskId })).output);
  expect(again).toEqual({ taskId: tasks.docs.taskId, status: "completed" });
  expect((await read(tasks.docs)).summary).toContain("echo: write the docs");
  // A task belongs to the session that started it.
  const other = await parentOf(host);
  expect((await use(host, agent, other, "task_status", { taskId: tasks.docs.taskId })).text).toMatch(/task_not_found.*Next: call `delegate_task` first/s);
});

test("a child that fails before saying anything still tells the parent why, in its status and in the wake", async () => {
  const { host, agent } = await machine();
  const parent = await parentOf(host);
  await use(host, agent, parent, "delegate_task", { task: "/fail", title: "Broken", target: { providerInstanceId: "claudeAgent" } });
  await until(() => host.chat(parent).messages.length === 3 && host.chat(parent).status === "ready");
  expect(wakeOf(host.chat(parent).messages[2])).toMatchObject({ cause: "subagent", runs: [{ name: "Broken", status: "failed" }] });
  expect(textOf(host.chat(parent).messages[2])).toContain("- Broken on this machine (failed): The agent stopped with an error");
});

test("delegation is one level deep: a child has no delegation tools, and is refused when it tries", async () => {
  const { host, agent, gate } = await machine();
  const parent = await parentOf(host);
  gate.close("hold the child");
  const started = taskOf(await use(host, agent, parent, "delegate_task", { task: "hold the child", target: { providerInstanceId: "codex" } }));
  const child = started.childThreadId ?? "";
  expect(host.delegation.isDelegated(child)).toBe(true);
  expect(host.delegation.isDelegated(parent)).toBe(false);
  // The child's turn was given only the workspace tool and no delegation instructions.
  const turn = agent.offered.findLast((tools) => !tools.includes("delegate_task"));
  expect(turn).toEqual(["koi_workspace_info"]);
  expect(agent.instructions.at(-1)).toBeUndefined();
  expect(agent.instructions[0]).toContain("As a subagent or child, do the work yourself. Start no delegates.");

  // Asked to delegate anyway (the user types it into the child's session), the host has no such tool for it.
  gate.open("hold the child");
  await until(() => stateOf(host, started) === "done");
  const before = agent.results.length;
  await host.send(child, call("delegate_task", { task: "grandchild" }));
  await until(() => agent.results.length > before && host.chat(child).status === "ready");
  expect(agent.results[before].isError).toBe(true);
  expect(agent.results[before].output).toBe("This tool is unavailable.");
  expect(host.sessions().filter((session) => host.delegation.isDelegated(session.id))).toHaveLength(1);
});

test("a child that asks a question: status says so and `wait` ends there; answering it on the child's session resumes it", async () => {
  const { host, agent } = await machine();
  const parent = await parentOf(host);
  const target = { providerInstanceId: "claudeAgent" };
  const waited = taskOf(await use(host, agent, parent, "delegate_task", { task: "/ask text", title: "Asks", target, mode: "wait", timeoutMs: 30_000 }));
  // The question ended the wait, which did not time out.
  expect(waited).toMatchObject({ status: "waiting", workState: "working", hasPendingQuestion: true, pendingApproval: null, waitTimedOut: false });
  expect(waited.next).toContain("the user answers it on the child's session");
  const child = waited.childThreadId ?? "";
  const status = taskOf(await use(host, agent, parent, "task_status", { taskId: waited.taskId }));
  expect(status).toMatchObject({ status: "waiting", hasPendingQuestion: true });
  expect(runsOf(host.chat(parent).messages)[0]).toMatchObject({ blocked: "question", status: "running" });

  const request = pendingQuestion(host, child);
  if (request?.type !== "data-question") throw new Error("The child asked nothing");
  await host.answerQuestion(child, request.id ?? "", { answers: Object.fromEntries(request.data.questions.map((question) => [question.id, "blue"])) });
  await until(() => stateOf(host, waited) === "done");
  const after = taskOf(await use(host, agent, parent, "task_status", { taskId: waited.taskId }));
  expect(after).toMatchObject({ status: "completed", hasPendingQuestion: false, workState: "result_available" });
  expect(after.summary).toContain("blue");
});

test("runtimeMode: inherit by default, narrower on request, wider than the parent refused; an approval is a pending approval, not a block of the parent", async () => {
  const { host, agent } = await machine();
  const target = { providerInstanceId: "claudeAgent" };
  const modeOf = (task: DelegateTaskResult) => childOf(host, task)?.permissionMode;

  // A parent that asks before changes: the child does too, and nothing wider can be asked.
  const asking = await parentOf(host);
  const wide = await use(host, agent, asking, "delegate_task", { task: "x", target, runtimeMode: "full-access" });
  expect(wide.text).toMatch(/runtime_mode_escalation_denied: A task here may do at most "approval-required" .* "full" is wider Next: omit `runtimeMode` to inherit "approval-required"/s);
  const mid = await use(host, agent, asking, "delegate_task", { task: "x", target, runtimeMode: "auto-accept-edits" });
  expect(mid.text).toContain("runtime_mode_escalation_denied");
  const supervised = taskOf(await use(host, agent, asking, "delegate_task", { task: "needs approval", target, runtimeMode: "approval-required" }));
  expect(modeOf(supervised)).toBe("default");
  // The child's approval is reported, with its kind; the parent is not blocked by it, and nothing the parent can call answers it.
  await until(() => childOf(host, supervised)?.waiting === true);
  const pending = taskOf(await use(host, agent, asking, "task_status", { taskId: supervised.taskId }));
  expect(pending).toMatchObject({ status: "waiting", workState: "working", hasPendingQuestion: false, pendingApproval: { requestId: "a", kind: "command" } });
  expect(pending.next).toContain("the user answers it on the child's session");
  expect(host.chat(asking).status).toBe("ready");
  await host.approve(supervised.childThreadId ?? "", "a", "allow");
  await until(() => stateOf(host, supervised) === "done");

  // A parent that accepts edits lends them, or less.
  const editing = await parentOf(host, { mode: "acceptEdits" });
  const inherited = taskOf(await use(host, agent, editing, "delegate_task", { task: "inherit", target, runtimeMode: "inherit" }));
  expect(modeOf(inherited)).toBe("acceptEdits");
  const omitted = taskOf(await use(host, agent, editing, "delegate_task", { task: "omit", target }));
  expect(modeOf(omitted)).toBe("acceptEdits");
  const narrower = taskOf(await use(host, agent, editing, "delegate_task", { task: "narrow", target, runtimeMode: "approval-required" }));
  expect(modeOf(narrower)).toBe("default");
  expect((await use(host, agent, editing, "delegate_task", { task: "x", target, runtimeMode: "full-access" })).text).toContain("runtime_mode_escalation_denied");
  const capabilities = await use(host, agent, editing, "orchestrator_capabilities");
  expect(capabilities.output).toMatchObject({ runtimeMode: "auto-accept-edits", providers: [{ runtimeModes: ["approval-required", "auto-accept-edits"] }, { runtimeModes: ["approval-required", "auto-accept-edits"] }] });

  // A parent with full access may hand out any of the three.
  const full = await parentOf(host, { mode: "bypassPermissions" });
  const modes: (string | undefined)[] = [];
  for (const runtimeMode of ["full-access", "auto-accept-edits", "approval-required"]) modes.push(modeOf(taskOf(await use(host, agent, full, "delegate_task", { task: runtimeMode, target, runtimeMode }))));
  expect(modes).toEqual(["bypassPermissions", "acceptEdits", "default"]);
  expect(((await use(host, agent, full, "orchestrator_capabilities")).output as { runtimeMode: string }).runtimeMode).toBe("full-access");
});

test("a retry with the same clientRequestId is the same task and starts one child; a new call is a new task", async () => {
  const { host, agent } = await machine();
  const parent = await parentOf(host);
  const target = { providerInstanceId: "claudeAgent" };
  const first = taskOf(await use(host, agent, parent, "delegate_task", { task: "review", target, clientRequestId: "review-r1" }));
  const children = () => host.sessions().filter((session) => host.delegation.isDelegated(session.id)).length;
  expect(children()).toBe(1);
  const retry = taskOf(await use(host, agent, parent, "delegate_task", { task: "review", target, clientRequestId: "review-r1" }));
  expect(retry.taskId).toBe(first.taskId);
  expect(retry.childThreadId).toBe(first.childThreadId);
  expect(children()).toBe(1);
  // A review round is a new delegate: a new key (or none) is a new task and a new child.
  const second = taskOf(await use(host, agent, parent, "delegate_task", { task: "review", target, clientRequestId: "review-r2" }));
  const third = taskOf(await use(host, agent, parent, "delegate_task", { task: "review", target }));
  expect(new Set([first.taskId, second.taskId, third.taskId]).size).toBe(3);
  expect(children()).toBe(3);
  // The key is the parent session's: another session's same key is its own task.
  const other = await parentOf(host);
  const theirs = taskOf(await use(host, agent, other, "delegate_task", { task: "review", target, clientRequestId: "review-r1" }));
  expect(theirs.taskId).not.toBe(first.taskId);
  // A cancel retried is harmless too.
  const cancel = { taskId: first.taskId, clientRequestId: "stop-1" };
  const stopped = [await use(host, agent, parent, "task_cancel", cancel), await use(host, agent, parent, "task_cancel", cancel)].map((used) => taskCancelResult.parse(used.output).status);
  expect(stopped[0]).toBe("cancel_requested");
  await until(() => stateOf(host, first) === "stopped");
});

test("a background child's end wakes the parent once, and the transcript's run is the node the wake names", async () => {
  const { host, agent, gate } = await machine();
  const parent = await parentOf(host);
  gate.close("index the repo");
  const started = taskOf(await use(host, agent, parent, "delegate_task", { task: "index the repo", title: "Index", target: { providerInstanceId: "codex" } }));
  // The parent ended its turn; nothing was polled.
  gate.open("index the repo");
  await until(() => host.chat(parent).messages.length === 3 && host.chat(parent).status === "ready");
  const messages = host.chat(parent).messages;
  const wake = wakeOf(messages[2]);
  expect(wake).toMatchObject({ cause: "subagent", runs: [{ toolCallId: "call-1", name: "Index", status: "done" }] });
  expect(textOf(messages[2])).toBe("caller: Background agent finished while you were idle:\n- Index on this machine (done): caller: index the repo\nContinue with their results.");

  // The transcript's run card and the wake's run are one entry of the session's run index (the node every surface reads,
  // `conversation/run-surfaces.test.ts`): the wake's id finds the record, and the record says what the marker snapshot does.
  const [run] = runsOf(messages);
  expect(run).toMatchObject({ origin: "delegated", description: "Index", status: "done", background: true, result: "caller: index the repo", remote: { hostId: host.id, sessionId: started.childThreadId } });
  const mark = wake?.runs[0];
  if (!mark) throw new Error("The wake names no run");
  const indexed = runIndex(messages).get(mark.toolCallId);
  expect(indexed?.info).toBe(run);
  expect(indexed?.call).toMatchObject({ toolName: "delegate_task", state: "output-available" });
  expect({ name: mark.name, status: mark.status }).toEqual({ name: indexed?.info?.description, status: indexed?.info?.status });
  expect(runIndex(messages).top).toEqual(["call-1"]);
  await sleep(150);
  expect(host.chat(parent).messages).toHaveLength(3);
  // The wake carried the outcome: reading it afterwards is still possible, and wakes nobody again.
  expect(taskOf(await use(host, agent, parent, "task_status", { taskId: started.taskId }))).toMatchObject({ status: "completed" });
  await settled(host, parent);
  expect(host.chat(parent).messages.filter((message) => wakeOf(message))).toHaveLength(1);
});

test("koi_workspace_info names the session's workspace, takes no input, and `projectId` picks the child's workspace", async () => {
  const { host, agent } = await machine({ workspaces: ["/a", "/b"] });
  const inA = await parentOf(host);
  expect((await use(host, agent, inA, "koi_workspace_info")).output).toEqual({ workspace: "/a" });
  const inB = await parentOf(host, { workspace: "/b" });
  expect((await use(host, agent, inB, "koi_workspace_info")).output).toEqual({ workspace: "/b" });
  expect((await use(host, agent, inB, "koi_workspace_info", { path: "/a" })).isError).toBe(true);

  // Capabilities list both workspaces, the session's own marked current.
  const capabilities = await use(host, agent, inB, "orchestrator_capabilities");
  const { workspaces } = capabilitiesResult.parse(capabilities.output);
  expect([...workspaces].sort((left, right) => left.path.localeCompare(right.path))).toEqual([{ path: "/a", name: "a" }, { path: "/b", name: "b", current: true }]);
  const target = { providerInstanceId: "claudeAgent" };
  // A child runs in its parent's workspace unless `projectId` names another, by path or name.
  expect(childOf(host, taskOf(await use(host, agent, inB, "delegate_task", { task: "here", target })))?.workspace).toBe("/b");
  expect(childOf(host, taskOf(await use(host, agent, inB, "delegate_task", { task: "there", target: { ...target, projectId: "/a" } })))?.workspace).toBe("/a");
  expect(childOf(host, taskOf(await use(host, agent, inA, "delegate_task", { task: "by name", target: { ...target, projectId: "b" } })))?.workspace).toBe("/b");
  const missing = await use(host, agent, inA, "delegate_task", { task: "x", target: { ...target, projectId: "/nowhere" } });
  expect(missing.text).toMatch(/workspace_not_found: No workspace matches "\/nowhere" on Laptop Next: pass `target.projectId` as one of: (\/a, \/b|\/b, \/a)/);
  // The child itself is told its own workspace.
  const child = taskOf(await use(host, agent, inB, "delegate_task", { task: "where am I", target: { providerInstanceId: "codex" } })).childThreadId ?? "";
  await until(() => host.chat(child).status === "ready" && host.chat(child).messages.length === 2);
  const before = agent.results.length;
  await host.send(child, call("koi_workspace_info"));
  await until(() => agent.results.length > before);
  expect(agent.results[before].output).toEqual({ workspace: "/b" });
});

/** A machine whose `/repo` is a Git repository at commit `abc123` (answered from a script: the checkout is made by the worktree module's own git commands, recorded in `ran`). */
function repository() {
  const answers: Record<string, { exitCode?: number; stdout?: string }> = {
    "git rev-parse --show-toplevel": { stdout: "/repo\n" }, "git rev-parse --verify HEAD": { stdout: "abc123\n" }, "git ls-tree -r": { stdout: "100644 blob aa 10\ta.txt\0" },
    "git -c core.quotePath=false ls-tree": { stdout: "a.txt\0" }, "git grep": { exitCode: 1 }, "git rev-parse --verify --quiet": { exitCode: 1 }, "git worktree add": {}, "df": { stdout: "h\nx 1 1 99999999 1% /\n" },
  };
  return fakeSystem({ home: "/home/a", script: (argv) => Object.entries(answers).find(([prefix]) => argv.join(" ").startsWith(prefix))?.[1] });
}

test("isolation 'worktree' prepares a separate checkout from the parent's commit with a plain git worktree; 'shared' (the default) uses the parent's own", async () => {
  const fake = repository();
  const { host, agent } = await machine({ system: fake.system, workspaces: ["/repo"] });
  const parent = await parentOf(host, { workspace: "/repo" });
  const target = { providerInstanceId: "claudeAgent" };
  const additions = () => fake.ran.filter(({ argv }) => argv[1] === "worktree" && argv[2] === "add");

  const shared = taskOf(await use(host, agent, parent, "delegate_task", { task: "shared work", title: "Shared", target, isolation: "shared" }));
  const defaulted = taskOf(await use(host, agent, parent, "delegate_task", { task: "default work", target }));
  expect([childOf(host, shared)?.workspace, childOf(host, defaulted)?.workspace]).toEqual(["/repo", "/repo"]);
  expect(additions()).toEqual([]);

  const isolated = taskOf(await use(host, agent, parent, "delegate_task", { task: "isolated work", title: "Isolated", target, isolation: "worktree" }));
  const checkout = childOf(host, isolated)?.workspace ?? "";
  // The child works in a checkout of its own under the machine's worktree folder, on a new branch of the parent's HEAD commit.
  expect(checkout).toMatch(/^\/home\/a\/\.koi\/worktrees\/repo\/isolated-[0-9a-f]{6}$/);
  const [add] = additions();
  expect(add.argv.slice(0, 5)).toEqual(["git", "worktree", "add", "-q", "-b"]);
  expect(add.argv.slice(6)).toEqual([checkout, "abc123"]);
  expect(add.argv[5]).toMatch(/^koi\/isolated-[0-9a-f]{6}$/);
  // Plain `git worktree` is the default strategy: copy-on-write checkouts are a setting that is off, so nothing is cloned.
  expect(fake.ran.some(({ argv }) => argv[0] === "cp")).toBe(false);
  expect(isolated.link).toContain("koi://session");
  // Another isolated child is another checkout, never the first one again.
  const second = taskOf(await use(host, agent, parent, "delegate_task", { task: "more isolated work", title: "Isolated", target, isolation: "worktree" }));
  expect(childOf(host, second)?.workspace).not.toBe(checkout);
  expect(additions()).toHaveLength(2);

  // A folder that is no repository is refused with what to do, and made no child.
  const bare = fakeSystem({ home: "/home/a", script: (argv) => (argv.join(" ").startsWith("git rev-parse --show-toplevel") ? { exitCode: 128 } : undefined) });
  const plain = await machine({ system: bare.system });
  const lone = await parentOf(plain.host);
  const refused = await use(plain.host, plain.agent, lone, "delegate_task", { task: "x", target, isolation: "worktree" });
  expect(refused.text).toMatch(/isolation_unavailable.*not inside a Git repository.*Next: call again with `isolation: "shared"`/s);
  expect(plain.host.sessions().filter((session) => plain.host.delegation.isDelegated(session.id))).toEqual([]);
});

test("a follow-up to a finished isolated child whose checkout is gone is refused with what to do, and nothing reaches the child; with its checkout, it goes on there", async () => {
  const fake = repository();
  const { host, agent } = await machine({ system: fake.system, workspaces: ["/repo"] });
  const parent = await parentOf(host, { workspace: "/repo" });
  const task = taskOf(await use(host, agent, parent, "delegate_task", { task: "isolated work", title: "Isolated", target: { providerInstanceId: "codex" }, isolation: "worktree" }));
  const checkout = childOf(host, task)?.workspace ?? "";
  await until(() => stateOf(host, task) === "done");
  await settled(host, parent);
  const child = task.childThreadId ?? "";
  const messages = host.chat(child).messages.length;

  // The fake's `git worktree add` makes no folder: the checkout is gone, as after a clean task's checkout was removed.
  const refused = await use(host, agent, parent, "thread_send", { threadId: child, message: "more" });
  expect(refused.text).toContain(`thread_not_sendable: The child's isolated checkout ${checkout} on Laptop was removed`);
  expect(refused.text).toContain("Next: start a new `delegate_task` with `isolation: \"worktree\"`");
  expect(host.chat(child).messages).toHaveLength(messages);
  await fake.system.makeFolder(checkout);
  const sent = await use(host, agent, parent, "thread_send", { threadId: child, message: "more" });
  expect(sent.output).toMatchObject({ threadId: child, delivery: "started" });
  await until(() => host.chat(child).messages.length === messages + 2);
});

/** A source machine's `delegate_task` to Studio, in T3's shape. */
const toStudio = (input: Record<string, unknown>) => ({ ...input, target: { environmentId: "Studio" } });

test("a remote environment: listed reachable, a child there is a remoteChild, and an offline machine ends the task nowhere", async () => {
  const { source, target, mirror, link, agent } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const id = await source.createSession("/a");
  const listed = await use(source, agent, id, "orchestrator_capabilities", { environmentId: "Studio" });
  expect(listed.output).toMatchObject({
    environmentId: mirror.id, workspaces: [{ path: "/work", name: "work" }],
    environments: [{ this: true, delegation: "always", status: "reachable" }, { environmentId: mirror.id, label: "Studio", status: "reachable", delegation: "enabled", access: "full-access", }],
  });
  expect(((listed.output as { providers: unknown[] }).providers).length).toBeGreaterThan(0);

  const started = taskOf(await use(source, agent, id, "delegate_task", toStudio({ task: "build it", title: "Build" })));
  // A remote child has no thread of this machine: its machine, thread and label come as `remoteChild`.
  expect(started).toMatchObject({ childThreadId: null, remoteChild: { environmentId: mirror.id, label: "Studio" }, status: "running" });
  const child = started.remoteChild?.threadId ?? "";
  expect(targetOfLink(started.link ?? "")).toMatchObject({ host: mirror.id, session: child });
  await until(() => target.sessions().find((session) => session.id === child)?.waiting === true);

  // The link drops while it runs. The task is not failed: the parent reads it running, the host reads it unreachable.
  link.connection.set("offline");
  await until(() => runsOf(source.chat(id).messages)[0]?.link === "offline");
  expect(stateOf(source, started)).toBe("unreachable");
  const offline = taskOf(await use(source, agent, id, "task_status", { taskId: started.taskId }));
  // T3 has no word for it (see the TODO(t3-parity) on `taskStatuses` in contract.ts): not failed, still running, and `next` says it is out of reach.
  // What the child waited on when the link dropped is not reported as pending: it may be settled by now.
  expect(offline).toMatchObject({ status: "running", workState: "working", latestTerminalStatus: null, pendingApproval: null, hasPendingQuestion: false });
  expect(offline.next).toContain("out of reach");
  expect(runsOf(source.chat(id).messages)[0].status).toBe("running");
  const environments = (await use(source, agent, id, "orchestrator_capabilities")).output as { environments: { environmentId: string; status: string }[] };
  expect(environments.environments.find((each) => each.environmentId === mirror.id)?.status).toBe("unreachable");
  // A new task there is refused with a way out, and starts nothing.
  const refused = await use(source, agent, id, "delegate_task", toStudio({ task: "again" }));
  expect(refused.text).toMatch(/machine_unreachable: Studio is offline Next: omit `target.environmentId` to run on this machine/);
  expect(target.sessions()).toHaveLength(1);

  // The child finishes while it is out of reach, and the task is settled when the machine returns.
  await target.approve(child, "a", "allow");
  link.connection.set("connected");
  await until(() => stateOf(source, started) === "done");
  const finished = taskOf(await use(source, agent, id, "task_status", { taskId: started.taskId }));
  expect(finished.status).toBe("completed");
  expect(finished.summary).toContain("echo: build it");
});

test("a remote machine is off until enabled, capped by its access, and switching it off stops new tasks but not running ones", async () => {
  const { source, target, mirror, agent } = await pair({ agents: echoHarnesses });
  const id = await source.createSession("/a");
  const off = await use(source, agent, id, "delegate_task", toStudio({ task: "x" }));
  expect(off.text).toMatch(/delegation_disabled: Delegation to Studio is off Next: the user turns on "Let agents delegate to this machine" for Studio in Settings > Devices/);
  expect(target.sessions()).toHaveLength(0);

  // Capped at accepting edits: a parent with full access is held to the cap, and cannot ask for more.
  source.delegation.setAccess(mirror.id, "auto-accept-edits");
  await source.setPermissionMode(id, "bypassPermissions");
  const wide = await use(source, agent, id, "delegate_task", toStudio({ task: "x", runtimeMode: "full-access" }));
  expect(wide.text).toMatch(/runtime_mode_escalation_denied: A task on Studio may do at most "auto-accept-edits" \(the narrower of this session's mode and the machine's cap\); "full" is wider/);
  const capped = taskOf(await use(source, agent, id, "delegate_task", toStudio({ task: "capped" })));
  const cappedChild = capped.remoteChild?.threadId ?? "";
  await until(() => target.sessions().some((session) => session.id === cappedChild));
  expect(target.sessions().find((session) => session.id === cappedChild)?.permissionMode).toBe("acceptEdits");
  const capabilities = await use(source, agent, id, "orchestrator_capabilities", { environmentId: "Studio" });
  expect(capabilities.output).toMatchObject({ runtimeMode: "full-access", environments: [{}, { access: "auto-accept-edits" }], providers: [{ runtimeModes: ["approval-required", "auto-accept-edits"] }, { runtimeModes: ["approval-required", "auto-accept-edits"] }] });

  // The user switches the machine off: new tasks are refused, the running one is followed to its end.
  await until(() => target.sessions().find((session) => session.id === cappedChild)?.waiting === true);
  source.delegation.setAccess(mirror.id, undefined);
  expect((await use(source, agent, id, "delegate_task", toStudio({ task: "late" }))).text).toContain("delegation_disabled");
  const disabled = await use(source, agent, id, "orchestrator_capabilities", { environmentId: "Studio" });
  expect(disabled.output).toMatchObject({ providers: [], workspaces: [] });
  expect(textOf(source.chat(id).messages.at(-1))).toContain("Settings > Devices");
  await target.approve(cappedChild, "a", "allow");
  await until(() => stateOf(source, capped) === "done");
});

test("a remote fan-out: the parent cancels one child while its machine is unreachable and the stop lands on reconnect", async () => {
  const { source, target, mirror, link, agent } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const id = await source.createSession("/a");
  const keep = taskOf(await use(source, agent, id, "delegate_task", toStudio({ task: "keep", title: "Keep" })));
  const drop = taskOf(await use(source, agent, id, "delegate_task", toStudio({ task: "drop", title: "Drop" })));
  const [keepChild, dropChild] = [keep, drop].map((task) => task.remoteChild?.threadId ?? "");
  await until(() => [keepChild, dropChild].every((child) => target.sessions().find((session) => session.id === child)?.waiting === true));
  link.connection.set("offline");
  const cancelled = taskCancelResult.parse((await use(source, agent, id, "task_cancel", { taskId: drop.taskId, reason: "not needed" })).output);
  expect(cancelled.status).toBe("cancel_requested");
  const cancelling = taskOf(await use(source, agent, id, "task_status", { taskId: drop.taskId }));
  expect(cancelling.status).toBe("running");
  expect(cancelling.next).toContain("no wake follows a cancel");
  link.connection.set("connected");
  await until(() => stateOf(source, drop) === "stopped");
  await target.approve(keepChild, "a", "allow");
  await until(() => stateOf(source, keep) === "done");
  expect(taskOf(await use(source, agent, id, "task_status", { taskId: drop.taskId }))).toMatchObject({ status: "cancelled", latestTerminalStatus: "cancelled" });
  expect(taskOf(await use(source, agent, id, "task_status", { taskId: keep.taskId }))).toMatchObject({ status: "completed" });
  // Only the child that was not cancelled woke the parent, and the one that was is a quiet ending.
  await settled(source, id);
  const wakes = source.chat(id).messages.flatMap((message: AgentMessage) => wakeOf(message)?.runs ?? []);
  expect(wakes.map((run) => run.name).filter((name) => name === "Drop")).toEqual([]);
});

test("a child that names no harness fails out loud when the parent's own harness cannot run here, instead of running another", async () => {
  const { host, agent } = await machine({ parentGone: true });
  const parent = await parentOf(host);
  const failed = await use(host, agent, parent, "delegate_task", { task: "x" });
  expect(failed.isError).toBe(true);
  expect(String(failed.output)).toMatch(/unknown_agent.*harness \(codex\) is not installed on this machine.*Next: pass `target.providerInstanceId` as one of: claudeAgent/s);
  expect(host.sessions().filter((session) => session.id !== parent)).toHaveLength(0);
  // Naming a harness is still how to run it.
  const named = taskOf(await use(host, agent, parent, "delegate_task", { task: "y", target: { providerInstanceId: "claudeAgent" } }));
  expect(named.providerInstanceId).toBe("claudeAgent");
});
