import { expect, test } from "nsh/test";
import { accessOf, modeWithin } from "../../harness/access";
import { claudePermissionModes } from "../../harness/claude-code";
import { sleep } from "../../lib/sleep";
import { echoHarnesses } from "../../sync/testing";
import { type AgentMessage, wakeOf } from "../messages";
import type { LocalHost } from "..";
import { identityOf, matchWorkspace, repositoryKey } from "./identity";
import { codeOf } from "./protocol";
import { ask, pair, runsOf, say, taskIdOf, textOf, until } from "./testing";

/** A `delegate_task` call to the paired machine Studio, in T3 Code's input shape (`workspace` is its `target.projectId`). */
const delegate = ({ workspace, ...input }: Record<string, unknown>) => `call delegate_task ${JSON.stringify({ ...input, target: { environmentId: "Studio", projectId: workspace } })}`;

test("a repository is recognized by its remote whatever the protocol, login or case", () => {
  expect(repositoryKey("git@github.com:Me/Repo.git")).toBe("github.com/me/repo");
  expect(repositoryKey("https://user:secret@GitHub.com/me/repo/")).toBe("github.com/me/repo");
  expect(repositoryKey("ssh://git@github.com:22/me/repo.git")).toBe("github.com/me/repo");
  expect(repositoryKey("/srv/git/repo.git")).toBeUndefined();
  expect(repositoryKey("file:///srv/git/repo.git")).toBeUndefined();
  expect(repositoryKey("../repo")).toBeUndefined();
  expect(identityOf(new Map([["origin", "git@github.com:me/fork.git"], ["upstream", "git@github.com:org/repo.git"]]))).toBe("github.com/org/repo");
  expect(identityOf(new Map([["backup", "/mnt/backup/repo"], ["origin", "git@github.com:me/repo.git"]]))).toBe("github.com/me/repo");
});

test("a workspace matches only when exactly one checkout has the identity", () => {
  const workspaces = [{ path: "/a", identity: "x/y" }, { path: "/b", identity: "x/z" }, { path: "/c", identity: "x/z" }];
  expect(matchWorkspace("x/y", workspaces)).toEqual({ path: "/a" });
  expect(matchWorkspace("x/z", workspaces)).toEqual({ error: "several", candidates: ["/b", "/c"] });
  expect(matchWorkspace("x/q", workspaces)).toEqual({ error: "none", candidates: ["/a", "/b", "/c"] });
  expect(matchWorkspace(undefined, workspaces)).toMatchObject({ error: "none" });
});

test("a task's permission mode is the widest within the cap", () => {
  expect(modeWithin(claudePermissionModes, "approval-required")?.id).toBe("default");
  expect(modeWithin(claudePermissionModes, "auto-accept-edits")?.id).toBe("acceptEdits");
  expect(modeWithin(claudePermissionModes, "full")?.id).toBe("bypassPermissions");
  expect(accessOf({ access: undefined })).toBe("approval-required");
});

test("a task starts once however often its request repeats", async () => {
  const { target } = await pair();
  const request = { clientRequestId: "r1", workspace: "/work", access: "approval-required" as const, prompt: "do it", from: { machine: "Laptop", session: "s" } };
  const [first, second] = await Promise.all([target.startTask(request), target.startTask(request)]);
  const again = await target.startTask(request);
  expect(second.session).toBe(first.session);
  expect(again.session).toBe(first.session);
  expect(first.mode).toBe("default");
  expect(target.sessions().filter((session) => session.id === first.session)).toHaveLength(1);
  await until(() => target.chat(first.session).status === "ready" && target.chat(first.session).messages.length === 2);
  expect(target.chat(first.session).messages.filter((message) => message.role === "user")).toHaveLength(1);
  expect(target.delegation.isDelegated(first.session)).toBe(true);
});

test("a machine only starts tasks in its own workspaces, within a mode of its harness", async () => {
  const { target } = await pair();
  const request = { clientRequestId: "r2", workspace: "/etc", access: "full" as const, prompt: "x", from: { machine: "L", session: "s" } };
  expect(codeOf(await target.startTask(request).catch((error) => error))).toBe("workspace_not_found");
  expect(codeOf(await target.startTask({ ...request, workspace: "/work", agent: "emacs" }).catch((error) => error))).toBe("unknown_agent");
  expect(codeOf(await target.startTask({ ...request, workspace: "/work", prompt: "" }).catch((error) => error))).toBe("invalid_request");
  expect(target.sessions()).toHaveLength(0);
});

test("delegation is off until the user enables the machine", async () => {
  const { source, target } = await pair();
  const { chat } = await ask(source, delegate({ task: "build it" }));
  const call = chat.messages[1].parts.find((part) => part.type === "dynamic-tool");
  expect(call?.type === "dynamic-tool" && call.state).toBe("output-error");
  expect(textOf(chat.messages[1])).toContain("delegation_disabled");
  expect(target.sessions()).toHaveLength(0);
  expect(runsOf(chat.messages)).toEqual([]);
});

test("a delegated task is an ordinary session there, a run record here, and its end wakes the agent once", async () => {
  const { source, target, mirror, agent } = await pair();
  source.delegation.setAccess(mirror.id, "full");
  const { id, chat } = await ask(source, delegate({ task: "build it", title: "Build" }));
  // The agent got an answer at once and the run is on its reply.
  const [run] = runsOf(chat.messages);
  expect(run).toMatchObject({ origin: "delegated", description: "Build", background: true, remote: { hostId: mirror.id, machineName: "Studio" } });
  expect(textOf(chat.messages[1])).toContain("Completion wakes this session. Do not wait on it or poll it");

  await until(() => runsOf(source.chat(id).messages)[0]?.status === "done");
  const done = runsOf(source.chat(id).messages)[0];
  expect(done.result).toBe("echo: build it");
  expect(done.remote?.sessionId).toBeDefined();
  expect(done.usage?.totalTokens).toBeGreaterThan(0);

  // The child is a session on the target, started in a mode within the delegating session's and the cap.
  const child = target.sessions().find((session) => session.id === done.remote?.sessionId);
  expect(child).toMatchObject({ workspace: "/work", permissionMode: "default", title: "Build" });
  expect(target.chat(child?.id ?? "").messages.map((message) => textOf(message))).toEqual(["build it", "echo: build it"]);

  // The agent is woken with the result, in a reply marked as a wake.
  await until(() => source.chat(id).messages.length === 3 && source.chat(id).status === "ready");
  const wake = source.chat(id).messages[2];
  expect(wakeOf(wake)).toMatchObject({ cause: "subagent", runs: [{ toolCallId: "call-1", status: "done" }] });
  expect(textOf(wake)).toBe("caller: Background agent finished while you were idle:\n- Build on Studio (done): echo: build it\nContinue with their results.");
  await sleep(150);
  expect(source.chat(id).messages).toHaveLength(3);
  expect(agent.offered[0]).toEqual(["orchestrator_capabilities", "delegate_task", "task_status", "task_cancel", "thread_send", "koi_workspace_info"]);
});

test("reading a finished task's result means the agent is not woken for it", async () => {
  const { source, mirror } = await pair({ links: { startWait: 3000 } });
  source.delegation.setAccess(mirror.id, "full");
  const { id, chat } = await ask(source, delegate({ task: "quick", mode: "wait" }));
  // `wait` returned the result itself.
  expect(textOf(chat.messages[1])).toContain("\"status\":\"completed\"");
  expect(textOf(chat.messages[1])).toContain("echo: quick");
  await sleep(200);
  expect(source.chat(id).messages).toHaveLength(2);
});

test("a task is never wider than its delegating session or the machine's cap, and says so", async () => {
  const { source, target, mirror } = await pair();
  source.delegation.setAccess(mirror.id, "auto-accept-edits");
  const widened = await ask(source, delegate({ task: "x", runtimeMode: "full-access" }));
  expect(textOf(widened.chat.messages[1])).toContain("runtime_mode_escalation_denied");
  // The session itself asks before changes: the cap does not lift it.
  const plain = await ask(source, delegate({ task: "y" }));
  await until(() => runsOf(plain.chat.messages)[0]?.remote?.sessionId !== undefined);
  const child = target.sessions().find((session) => session.id === runsOf(plain.chat.messages)[0].remote?.sessionId);
  expect(child?.permissionMode).toBe("default");
  // A session that may accept edits can lend them.
  const id = await source.createSession("/a");
  await source.setPermissionMode(id, "acceptEdits");
  await source.send(id, delegate({ task: "z" }));
  await until(() => runsOf(source.chat(id).messages)[0]?.remote?.sessionId !== undefined);
  expect(target.sessions().find((session) => session.id === runsOf(source.chat(id).messages)[0].remote?.sessionId)?.permissionMode).toBe("acceptEdits");
});

test("the workspace is the unique checkout of the same repository, else it must be named", async () => {
  const { source, target, mirror } = await pair({ targetRemotes: { "/work": "https://github.com/me/repo", "/other": "git@github.com:me/repo.git", "/lone": "git@github.com:me/else.git" } });
  await target.addWorkspace("/other");
  await target.addWorkspace("/lone");
  source.delegation.setAccess(mirror.id, "full");
  const several = await ask(source, delegate({ task: "x" }));
  expect(textOf(several.chat.messages[1])).toContain("workspace_ambiguous");
  const named = await ask(source, delegate({ task: "x", workspace: "/other" }));
  await until(() => runsOf(named.chat.messages)[0]?.remote?.sessionId !== undefined);
  expect(target.sessions().find((session) => session.id === runsOf(named.chat.messages)[0].remote?.sessionId)?.workspace).toBe("/other");
  const missing = await ask(source, delegate({ task: "x", workspace: "/nowhere" }));
  expect(textOf(missing.chat.messages[1])).toContain("workspace_not_found");
});

test("a delegated child cannot delegate", async () => {
  const { source, target, mirror, agent } = await pair();
  source.delegation.setAccess(mirror.id, "full");
  await ask(source, delegate({ task: "hi" }));
  await until(() => target.sessions().some((session) => session.title !== "New session"));
  expect(target.sessions()).toHaveLength(1);
  expect(target.delegation.delegatedBy(target.sessions()[0].id)?.machine).toBe("Laptop");
  expect(agent.offered).toHaveLength(1);
});

const waiting = (target: LocalHost, child: string) => until(() => target.sessions().find((session) => session.id === child)?.waiting === true);
const childOf = (messages: AgentMessage[]) => runsOf(messages)[0]?.remote?.sessionId ?? "";
const status = (messages: AgentMessage[]) => runsOf(messages)[0]?.status;

test("a child that waits for approval is reported blocked, answered by the user there, and then finishes", async () => {
  const { source, target, mirror } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const { id, chat } = await ask(source, delegate({ task: "needs approval" }));
  const child = childOf(chat.messages);
  await until(() => runsOf(source.chat(id).messages)[0]?.blocked === "approval");
  // The agent can read that it is blocked; nothing it can call unblocks it.
  const read = await say(source, id, `call task_status ${JSON.stringify({ taskId: taskIdOf(source.chat(id).messages) })}`);
  expect(textOf(read)).toContain('"status":"waiting"');
  expect(textOf(read)).toContain('"pendingApproval":{"requestId":"a","kind":"command"');
  expect(textOf(read)).toContain('"workState":"working"');
  expect(textOf(read)).not.toContain("approve");
  await waiting(target, child);
  await target.approve(child, "a", "allow");
  await until(() => status(source.chat(id).messages) === "done");
  expect(runsOf(source.chat(id).messages)[0].blocked).toBeUndefined();
});

test("a child's question is reported blocked on the question until the user answers it there", async () => {
  const { source, target, mirror } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const { id, chat } = await ask(source, delegate({ task: "/ask text" }));
  const child = childOf(chat.messages);
  await until(() => runsOf(source.chat(id).messages)[0]?.blocked === "question");
  const request = target.chat(child).messages.at(-1)?.parts.find((part) => part.type === "data-question" && part.data.status === "pending");
  if (request?.type !== "data-question") throw new Error("The child asked nothing");
  await target.answerQuestion(child, request.id ?? "", { answers: Object.fromEntries(request.data.questions.map((question) => [question.id, "yes"])) });
  await until(() => status(source.chat(id).messages) === "done");
});

test("a lost start is retried, and a task that ends while its machine is out of reach is settled on reconnect", async () => {
  const { source, target, mirror, link } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  link.fail("startTask");
  const { id, chat } = await ask(source, delegate({ task: "long" }));
  expect(link.calls.filter((call) => call === "startTask")).toHaveLength(1);
  const child = childOf(chat.messages);
  await waiting(target, child);
  link.connection.set("offline");
  await until(() => runsOf(source.chat(id).messages)[0]?.link === "offline");
  // It goes on there while the link is down.
  await target.approve(child, "a", "allow");
  await sleep(60);
  expect(status(source.chat(id).messages)).toBe("running");
  link.connection.set("connected");
  await until(() => status(source.chat(id).messages) === "done");
  expect(runsOf(source.chat(id).messages)[0].link).toBeUndefined();
});

test("a task is followed again after the delegating host restarts, and its wake still comes", async () => {
  const { source, target, mirror, restart } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const { id, chat } = await ask(source, delegate({ task: "across restarts" }));
  const child = childOf(chat.messages);
  await waiting(target, child);
  await sleep(100);
  source.delegation.close();
  const again = restart();
  await again.ready;
  await until(() => again.sessions().some((session) => session.id === id));
  await target.approve(child, "a", "allow");
  await until(() => status(again.chat(id).messages) === "done" && again.chat(id).messages.length === 3 && again.chat(id).status === "ready");
  expect(wakeOf(again.chat(id).messages[2])).toMatchObject({ cause: "subagent", runs: [{ status: "done" }] });
});

test("cancelling is retried while the machine is out of reach, ends the task stopped, and wakes nobody", async () => {
  const { source, target, mirror, link } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const { id, chat } = await ask(source, delegate({ task: "stop me" }));
  const child = childOf(chat.messages);
  await waiting(target, child);
  link.connection.set("offline");
  const reply = await say(source, id, `call task_cancel ${JSON.stringify({ taskId: taskIdOf(chat.messages), reason: "not needed" })}`);
  expect(textOf(reply)).toContain('"status":"cancel_requested"');
  await sleep(60);
  expect(target.sessions().find((session) => session.id === child)?.status).not.toBe("ready");
  link.connection.set("connected");
  await until(() => status(source.chat(id).messages) === "stopped");
  expect(link.calls).toContain("stop");
  await sleep(150);
  expect(source.chat(id).messages).toHaveLength(4);
});

test("tasks that end together wake the agent once", async () => {
  const { source, target, mirror } = await pair({ agents: echoHarnesses });
  source.delegation.setAccess(mirror.id, "full");
  const id = await source.createSession("/a");
  for (const task of ["one", "two"]) await say(source, id, delegate({ task, title: task }));
  const children = runsOf(source.chat(id).messages).map((run) => run.remote?.sessionId ?? "");
  await Promise.all(children.map((child) => waiting(target, child)));
  await Promise.all(children.map((child) => target.approve(child, "a", "allow")));
  await until(() => runsOf(source.chat(id).messages).every((run) => run.status === "done") && source.chat(id).messages.length === 5 && source.chat(id).status === "ready");
  expect(wakeOf(source.chat(id).messages[4])?.runs.map((run) => run.name).sort()).toEqual(["one", "two"]);
  await sleep(150);
  expect(source.chat(id).messages).toHaveLength(5);
});

test("a paired machine that is not enabled is listed with its state, never described, and tasks belong to their session", async () => {
  const { source, mirror } = await pair();
  const { chat } = await ask(source, `call orchestrator_capabilities ${JSON.stringify({ environmentId: "Studio" })}`);
  expect(textOf(chat.messages[1])).toContain('"delegation":"disabled"');
  expect(textOf(chat.messages[1])).toContain('"providers":[]');
  expect(textOf(chat.messages[1])).not.toContain("/work");
  // It says what to do: the user enables it, or this machine runs the child.
  expect(textOf(chat.messages[1])).toContain("Settings > Devices");
  source.delegation.setAccess(mirror.id, "read-only");
  const enabled = await ask(source, `call orchestrator_capabilities ${JSON.stringify({ environmentId: "Studio" })}`);
  expect(textOf(enabled.chat.messages[1])).toContain("/work");
  expect(textOf(enabled.chat.messages[1])).toContain('"access":"approval-required"');
  const other = await ask(source, `call task_status ${JSON.stringify({ taskId: "task-nope" })}`);
  expect(textOf(other.chat.messages[1])).toContain("task_not_found");
});
