// A child's long result reaches the delegating agent whole, through a file on its machine, and the agent continues a
// child it delegated with `thread_send`: a finished one as a new task that wakes it again, a running one in its task.
// Fake harnesses on one machine, never a billed prompt.
import { expect, test } from "nsh/test";
import { deferred } from "../../lib/deferred";
import type { LocalHost } from "..";
import { codeOf } from "./protocol";
import { ask, caller, pair, runsOf, say, solo, stubDelegation, textOf, until } from "./testing";

/** The child runs Claude Code: an agent that echoes, unless a test gives it another. */
const claude = { providerInstanceId: "claudeAgent" };
const call = (tool: string, input: unknown = {}) => `call ${tool} ${JSON.stringify(input)}`;
const asCodex = (host: LocalHost, prompt: string) => ask(host, prompt, "/a", "codex");
/** The JSON a tool returned, from the caller's words "<tool> returned: <json>". */
const output = (text: string) => JSON.parse(text.slice(text.indexOf("{")));

test("a result longer than `summary` carries is written to a file on the agent's machine, named by task_status and the wake, paged by `textOffset`, and goes with the session", async () => {
  const { host } = await solo();
  const long = `start ${"x".repeat(6000)} end`;
  const { id } = await asCodex(host, call("delegate_task", { target: claude, task: long, title: "Long" }));
  // Completion wakes the agent, and the wake leads with where the whole result is, before the part it clips.
  await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready");
  const [run] = runsOf(host.chat(id).messages);
  expect(run.result).toBe(`echo: ${long}`);
  const wake = textOf(host.chat(id).messages[2]);
  const path = /in (\S+\.md)/.exec(wake)?.[1] ?? "";
  expect(path).toMatch(new RegExp(`^/home/a/\\.koi/tasks/${host.id}/task-[^/]+\\.md$`));
  expect(wake).toContain(`All ${run.result?.length} characters are in ${path}; read it with your file tools.`);

  const status = output(textOf(await say(host, id, call("task_status", { taskId: path.slice(path.lastIndexOf("/") + 1, -3) }))));
  expect(status.summary.length).toBeLessThan(4200);
  expect(status.summary.startsWith("echo: start xxx")).toBe(true);
  expect(status.summary).toContain(`[Clipped at 4000 of ${run.result?.length} characters. All ${run.result?.length} characters are in ${path}; or read on with \`textOffset: 4000\`.]`);
  expect(status.next).toContain(`read all of it from ${path} with your file tools`);
  // The file is the whole result, readable on the agent's machine.
  expect(await host.readFile(path)).toMatchObject({ kind: "text", text: `echo: ${long}` });
  // It also reads on in pages, as T3's thread reads page cut-off text: `textTruncated` and `nextTextOffset` say where the next starts.
  expect(status).toMatchObject({ textTruncated: true, nextTextOffset: 4000 });
  const taskId = status.taskId;
  const rest = output(textOf(await say(host, id, call("task_status", { taskId, textOffset: 4000 }))));
  expect(rest).toMatchObject({ summary: `echo: ${long}`.slice(4000), textTruncated: false, nextTextOffset: null });
  const past = textOf(await say(host, id, call("task_status", { taskId, textOffset: 7000 })));
  expect(past).toContain("task_status failed: invalid_request: `textOffset` 7000 is past the end of the result");

  await host.removeSession(id);
  let gone = false;
  for (let i = 0; i < 100 && !gone; i++) gone = await host.readFile(path).then(() => false, () => true);
  expect(gone).toBe(true);
});

test("a short result stays whole in `summary`, and no file is written", async () => {
  const { host } = await solo();
  const { id } = await asCodex(host, call("delegate_task", { target: claude, task: "short", title: "Short" }));
  await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready");
  expect(textOf(host.chat(id).messages[2])).not.toContain(".koi/tasks");
  const taskId = output(textOf(host.chat(id).messages[1])).taskId;
  const status = output(textOf(await say(host, id, call("task_status", { taskId }))));
  expect(status.summary).toBe("echo: short");
  expect(status.next).toBeUndefined();
  expect(status.textTruncated).toBeUndefined();
});

test("a follow-up to a finished child starts its next turn as a new task with its own usage, and its completion wakes the agent again", async () => {
  const { host } = await solo();
  const { id } = await asCodex(host, call("delegate_task", { target: claude, task: "first", title: "Child" }));
  await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready");
  const first = output(textOf(host.chat(id).messages[1]));

  const sent = output(textOf(await say(host, id, call("thread_send", { threadId: first.childThreadId, message: "second" }))));
  expect(sent).toMatchObject({ threadId: first.childThreadId, delivery: "started", link: first.link });
  expect(sent.taskId).not.toBe(first.taskId);
  // The child keeps its context: the same session, its second turn.
  await until(() => host.chat(first.childThreadId).messages.length === 4 && host.chat(first.childThreadId).status === "ready");
  expect(host.chat(first.childThreadId).messages.map((message) => textOf(message))).toEqual(["first", "echo: first", "second", "echo: second"]);
  // Both prompts the child took say who sent them, its sender being the delegating session; a user's own would say none.
  const prompts = host.chat(first.childThreadId).messages.filter((message) => message.role === "user");
  expect(prompts.map((message) => message.metadata?.origin)).toEqual([{ host: host.id, session: id, agent: "codex" }, { host: host.id, session: id, agent: "codex" }]);
  // The follow-up is a run of its own, done with the new reply (never the old one), and it wakes the agent.
  await until(() => runsOf(host.chat(id).messages).length === 2 && runsOf(host.chat(id).messages)[1].status === "done");
  expect(runsOf(host.chat(id).messages).map((run) => run.result)).toEqual(["echo: first", "echo: second"]);
  // Each run counts its own turn's 12,400 tokens, never the child session's total.
  expect(runsOf(host.chat(id).messages).map((run) => run.usage?.totalTokens)).toEqual([12_400, 12_400]);
  await until(() => host.chat(id).messages.length === 6 && host.chat(id).status === "ready");
  expect(textOf(host.chat(id).messages[5])).toContain("- Child on this machine (done): echo: second");
  const status = output(textOf(await say(host, id, call("task_status", { taskId: sent.taskId }))));
  expect(status).toMatchObject({ status: "completed", summary: "echo: second", childThreadId: first.childThreadId });
});

test("a follow-up queued for a running child joins its task, which ends with the turn the message started", async () => {
  const release = deferred<void>();
  const child = caller([], (prompt) => (prompt === "first" ? release.promise : undefined));
  const { host } = await solo({ child: child.harness });
  const { id } = await asCodex(host, call("delegate_task", { target: claude, task: "first", title: "Held" }));
  const first = output(textOf(host.chat(id).messages[1]));
  expect(first.status).toBe("running");

  const sent = output(textOf(await say(host, id, call("thread_send", { threadId: first.childThreadId, message: "second", mode: "queue" }))));
  expect(sent).toMatchObject({ taskId: first.taskId, delivery: "queued", status: "queued" });
  release.resolve();
  // The first turn's end does not end the task: the queued message runs next, and its reply is the result.
  await until(() => runsOf(host.chat(id).messages)[0]?.status === "done");
  expect(runsOf(host.chat(id).messages)).toHaveLength(1);
  expect(runsOf(host.chat(id).messages)[0].result).toBe("caller: second");
  expect(host.chat(first.childThreadId).messages.map((message) => textOf(message))).toEqual(["first", "caller: first", "second", "caller: second"]);
});

test("a follow-up retried with the same clientRequestId answers what the first did and reaches the child once", async () => {
  const release = deferred<void>();
  const child = caller([], (prompt) => (prompt === "first" ? release.promise : undefined));
  const { host } = await solo({ child: child.harness });
  const { id } = await asCodex(host, call("delegate_task", { target: claude, task: "first", title: "Held" }));
  const first = output(textOf(host.chat(id).messages[1]));

  const send = { threadId: first.childThreadId, message: "second", mode: "queue", clientRequestId: "once" };
  const sent = output(textOf(await say(host, id, call("thread_send", send))));
  const again = output(textOf(await say(host, id, call("thread_send", send))));
  expect(again).toEqual(sent);
  expect(sent).toMatchObject({ taskId: first.taskId, delivery: "queued" });
  expect(host.sessions().find((session) => session.id === first.childThreadId)?.queue).toHaveLength(1);
  release.resolve();
  await until(() => runsOf(host.chat(id).messages)[0]?.status === "done");
  expect(host.chat(first.childThreadId).messages.map((message) => textOf(message))).toEqual(["first", "caller: first", "second", "caller: second"]);
  // A follow-up that started a new task is answered the same way.
  await until(() => host.chat(id).status === "ready");
  const next = { threadId: first.childThreadId, message: "third", clientRequestId: "later" };
  const started = output(textOf(await say(host, id, call("thread_send", next))));
  expect(output(textOf(await say(host, id, call("thread_send", next))))).toMatchObject({ taskId: started.taskId, messageId: started.messageId, delivery: "started" });
  await until(() => host.chat(first.childThreadId).messages.length >= 6 && host.chat(first.childThreadId).status === "ready");
  expect(host.chat(first.childThreadId).messages.filter((message) => textOf(message) === "third")).toHaveLength(1);
});

test("only the session that delegated a child messages it: another session, a delegated one, or an idle steer is refused with what to do", async () => {
  const { host } = await solo();
  const { id } = await asCodex(host, call("delegate_task", { target: claude, task: "first", title: "Child" }));
  await until(() => host.chat(id).messages.length === 3 && host.chat(id).status === "ready");
  const { childThreadId } = output(textOf(host.chat(id).messages[1]));

  const other = await asCodex(host, call("thread_send", { threadId: childThreadId, message: "hijack" }));
  expect(textOf(other.chat.messages[1])).toContain("thread_send failed: task_not_found:");
  expect(textOf(other.chat.messages[1])).toContain("Next: call `delegate_task` first");
  const steer = textOf(await say(host, id, call("thread_send", { threadId: childThreadId, message: "now", mode: "steer" })));
  expect(steer).toContain("thread_not_sendable: The child is idle");
  expect(host.chat(childThreadId).messages).toHaveLength(2);
  // A child has no tools to message anyone, and the handler refuses it anyway.
  const error = await stubDelegation(["child"]).send("child", "call-1", { thread: "x", message: "m" }).catch((failure) => failure);
  expect(codeOf(error)).toBe("delegation_depth_exceeded");
});

test("a follow-up reaches a child on a paired machine, and its long result comes back whole to a file on the delegating machine", async () => {
  const { source, target, mirror } = await pair();
  source.delegation.setAccess(mirror.id, "full");
  const { id } = await ask(source, call("delegate_task", { task: "first", title: "Remote", target: { environmentId: "Studio" } }));
  await until(() => source.chat(id).messages.length === 3 && source.chat(id).status === "ready");
  const first = output(textOf(source.chat(id).messages[1]));
  const child = first.remoteChild.threadId;

  const long = "y".repeat(6000);
  const sent = output(textOf(await say(source, id, call("thread_send", { environmentId: "Studio", threadId: child, message: long }))));
  expect(sent).toMatchObject({ threadId: child, delivery: "started" });
  // The mirror shows the first reply until the second turn starts there: the task ends with the second.
  await until(() => runsOf(source.chat(id).messages)[1]?.status === "done");
  expect(runsOf(source.chat(id).messages)[1].result).toBe(`echo: ${long}`);
  expect(target.chat(child).messages.map((message) => textOf(message))).toEqual(["first", "echo: first", long, `echo: ${long}`]);
  // Both prompts carry the delegating machine's id and session, which a mirror of the child resolves to the live title.
  expect(target.chat(child).messages.filter((message) => message.role === "user").map((message) => message.metadata?.origin?.session)).toEqual([id, id]);
  expect(target.chat(child).messages[0].metadata?.origin?.host).toBe(source.id);
  await until(() => source.chat(id).messages.length === 6 && source.chat(id).status === "ready");
  const path = /in (\S+\.md)/.exec(textOf(source.chat(id).messages[5]))?.[1] ?? "";
  expect(path.startsWith(`/home/a/.koi/tasks/${source.id}/`)).toBe(true);
  expect(await source.readFile(path)).toMatchObject({ kind: "text", text: `echo: ${long}` });
});
