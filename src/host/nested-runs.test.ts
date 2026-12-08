// Subagents that start subagents, through the host with a scripted Claude CLI (never a real one): what a run's record,
// its steps, the wake marker and the session's background mark say when a subagent's own subagents end, are stopped or
// outlive the turn. The fake speaks as the CLI does: a subagent's messages carry `parent_tool_use_id`.
import { expect, test } from "nsh/test";
import { type Emit, defineHarness, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import { subagentSteps } from "../harness/claude-subagents";
import { deferred } from "../lib/deferred";
import { sleep } from "../lib/sleep";
import { until } from "../sync/testing";
import { createHost } from ".";
import { type AgentMessage, parentOf, statusOf, subagentRun, subagentsIn, wakeOf } from "./messages";

type Block = Parameters<ReturnType<typeof subagentSteps>["said"]>[2][number];

/** The CLI as a script sees it: what the main agent and its subagents say, and the end of the turn. */
function cli(emit: Emit, later: Parameters<Parameters<typeof defineHarness>[1]>[2]["unprompted"]) {
  let open = true;
  const toolNames = new Map<string, string>();
  const steps = subagentSteps((part) => (open ? emit(part) : later.part(part)), toolNames);
  let uuid = 0;
  const id = () => `u${++uuid}`;
  const agentInput = (name: string, background: boolean) => ({ description: name, subagent_type: "general", prompt: `Do ${name}`, run_in_background: background });
  return {
    steps,
    /** The main agent calls Agent. */
    spawn(call: string, name: string, background = false) {
      toolNames.set(call, "Agent");
      emit({ type: "tool-call", toolCallId: call, toolName: "Agent", input: JSON.stringify(agentInput(name, background)), providerExecuted: true });
      steps.started(call, "Agent", agentInput(name, background));
    },
    /** The subagent running `parent` calls Agent. */
    spawnIn(parent: string, call: string, name: string, background = false) {
      steps.said(parent, id(), [{ type: "tool_use", id: call, name: "Agent", input: agentInput(name, background) }]);
    },
    /** The task of an Agent call starts (`background`: it goes on after the call returns). */
    start: (task: string, call: string, name: string, background = false) =>
      steps.task({ subtype: "task_started", task_id: task, tool_use_id: call, description: name, is_backgrounded: background }),
    /** The subagent `parent` reads a file. */
    read(parent: string, call: string) {
      steps.said(parent, id(), [{ type: "tool_use", id: call, name: "Read", input: { file_path: `/work/${call}` } } satisfies Block]);
      steps.answered(parent, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: call, content: "text" }] } });
    },
    /** The CLI's notification that a task ended. */
    end: (task: string, call: string, status: "completed" | "failed" | "stopped", summary = "") =>
      steps.task({ subtype: "task_notification", task_id: task, tool_use_id: call, status, summary, output_file: "" }),
    /** A task patched to `killed` (a subagent stopped it, as the user would). */
    kill: (task: string) => steps.task({ subtype: "task_updated", task_id: task, patch: { status: "killed" } }),
    /** The Agent call of the main agent returns, launched in the background or with its report. */
    returned(call: string, report?: string) {
      const result = report === undefined ? { status: "async_launched" } : { content: [{ type: "text", text: report }] };
      steps.returned({ type: "tool-result", toolCallId: call, toolName: "Agent", result, isError: false });
    },
    /** An Agent call of subagent `parent` returns its report. */
    returnedIn(parent: string, call: string, report: string) {
      steps.answered(parent, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: call, content: report }] }, tool_use_result: { content: [{ type: "text", text: report }] } });
    },
    finish() {
      finishTurn(emit, { unified: "stop", raw: "stop" });
      open = false;
    },
    /** The CLI's own turn with no prompt (its reply to what ended). */
    async reply(words: string) {
      const sink = later.turn();
      if (!sink) return;
      const finished = deferred<void>();
      startTurn({ ...sink, tools: [], skills: [] }, "scripted");
      sink.drive({ done: finished.promise, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools });
      sink.emit({ type: "text-start", id: "r" });
      sink.emit({ type: "text-delta", id: "r", delta: words });
      sink.emit({ type: "text-end", id: "r" });
      finishTurn(sink.emit, { unified: "stop", raw: "stop" });
      finished.resolve();
    },
  };
}
type Cli = ReturnType<typeof cli>;
/** A turn that stays open until the host stops it. */
const held = new Promise<void>(() => {});

/** A host whose Claude session runs `scripts[prompt]`; the turn is over when the script returns (one that never does is held open). */
async function scripted(scripts: Record<string, (cli: Cli) => Promise<void> | void>) {
  const harness = defineHarness("scripted", (_start, _resumed, events) => ({
    async promptTurn(options) {
      startTurn(options, "scripted");
      const text = promptContent(options.prompt);
      const script = typeof text === "string" ? scripts[text.trim()] : undefined;
      const turn = cli(options.emit, events.unprompted);
      const done = (async () => script?.(turn))();
      return { done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  const host = createHost("desk", "desk", { "claude-code": { harness }, codex: { harness } });
  const id = await host.createSession("/work");
  return { host, id, chat: host.chat(id) };
}

const reply = (messages: AgentMessage[]) => messages.findLast((message) => message.role === "assistant");
const infoOf = (messages: AgentMessage[], run: string) => subagentRun(messages, run)?.info;
const statuses = (messages: AgentMessage[], ...runs: string[]) => runs.map((run) => infoOf(messages, run)?.status);
const woken = (messages: AgentMessage[]) => messages.flatMap((message) => wakeOf(message) ?? []);

test("a subagent's Agent call is a run whose parent is the subagent's run, its steps are the grandchild's alone", async () => {
  const { host, id, chat } = await scripted({
    go(c) {
      c.spawn("X", "Plan");
      c.start("kx", "X", "Plan");
      c.spawnIn("X", "Y", "Dig");
      c.start("ky", "Y", "Dig");
      c.read("X", "rx");
      c.read("Y", "ry");
      c.spawnIn("X", "Z", "Check");
      c.start("kz", "Z", "Check");
      c.read("Z", "rz");
      c.spawnIn("Y", "W", "Deeper");
      c.start("kw", "W", "Deeper");
      c.read("W", "rw");
      c.end("kw", "W", "completed", "w done");
      c.end("kz", "Z", "completed", "z done");
      c.end("ky", "Y", "completed", "y done");
      c.end("kx", "X", "completed", "x done");
      c.returned("X", "x report");
      c.finish();
    },
  });
  await host.send(id, "go");
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  const message = reply(chat.messages);
  if (!message) throw new Error("no reply");
  const parents = Object.fromEntries(subagentsIn(message).map((run) => [run.toolCallId, run.info?.parentRunId]));
  // Depth 3: X under the main agent, Y and Z under X, W under Y.
  expect(parents).toEqual({ X: undefined, Y: "X", Z: "X", W: "Y" });
  // A step belongs to exactly one run: the one that did it.
  const stepsOf = (run: string) => message.parts.filter((part) => parentOf(part) === run && "toolCallId" in part && part.type === "tool-read").map((part) => "toolCallId" in part && part.toolCallId);
  expect([stepsOf("X"), stepsOf("Y"), stepsOf("Z"), stepsOf("W")]).toEqual([["rx"], ["ry"], ["rz"], ["rw"]]);
  expect(statuses(chat.messages, "X", "Y", "Z", "W")).toEqual(["done", "done", "done", "done"]);
});

test("a subagent stopping its own subagent stops that one alone: not the subagent, not the main agent, and no wake", async () => {
  const { host, id, chat } = await scripted({
    go: async (c) => {
      c.spawn("X", "Plan");
      c.start("kx", "X", "Plan");
      c.spawnIn("X", "Y", "Dig", true);
      c.start("ky", "Y", "Dig", true);
      c.read("Y", "ry");
      c.spawnIn("X", "Z", "Check");
      c.start("kz", "Z", "Check");
      // X stops Y (the CLI says it killed Y's task).
      c.kill("ky");
      await held;
    },
  });
  await host.send(id, "go");
  await until(() => infoOf(chat.messages, "Y")?.status === "stopped");
  // The subagent that stopped it and its sibling go on; the main agent's turn is still its own.
  expect(statuses(chat.messages, "X", "Y", "Z")).toEqual(["running", "stopped", "running"]);
  expect(chat.status).not.toBe("ready");
  await host.stop(id);
  await until(() => chat.status === "ready");
  expect(woken(chat.messages)).toEqual([]);
});

test("a subagent that is stopped takes its still-running subagents with it, never the other way", async () => {
  const { host, id, chat } = await scripted({
    go: async (c) => {
      c.spawn("X", "Plan");
      c.start("kx", "X", "Plan");
      c.spawnIn("X", "Y", "Dig");
      c.start("ky", "Y", "Dig");
      c.spawnIn("Y", "W", "Deeper");
      c.start("kw", "W", "Deeper");
      c.spawnIn("X", "S", "Sibling");
      c.start("ks", "S", "Sibling");
      // Y is killed while W, its own, still runs; X and the sibling go on, with the turn.
      c.kill("ky");
      await held;
    },
  });
  await host.send(id, "go");
  await until(() => infoOf(chat.messages, "Y")?.status === "stopped");
  expect(statuses(chat.messages, "X", "Y", "W", "S")).toEqual(["running", "stopped", "stopped", "running"]);
  await host.stop(id);
});

test("a failed Agent call of a subagent ends its run alone, and a parent's failure stops the grandchild under it", async () => {
  const { host, id, chat } = await scripted({
    go: async (c) => {
      c.spawn("X", "Plan");
      c.start("kx", "X", "Plan");
      c.spawnIn("X", "Y", "Dig");
      c.start("ky", "Y", "Dig");
      c.spawnIn("Y", "W", "Deeper");
      c.start("kw", "W", "Deeper");
      // X's Agent call for Y comes back as an error: Y failed (W, its own, goes with it); X runs on.
      c.steps.answered("X", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "Y", content: "no tokens", is_error: true }] } });
      await held;
    },
  });
  await host.send(id, "go");
  await until(() => infoOf(chat.messages, "Y")?.status === "failed");
  expect(statuses(chat.messages, "X", "Y", "W")).toEqual(["running", "failed", "stopped"]);
  await host.stop(id);
});

test("interrupting the main turn stops every run in the tree once, ends none by itself and wakes nobody", async () => {
  const { host, id, chat } = await scripted({
    go: async (c) => {
      c.spawn("X", "Plan");
      c.start("kx", "X", "Plan");
      c.spawnIn("X", "Y", "Dig");
      c.start("ky", "Y", "Dig");
      c.spawnIn("Y", "W", "Deeper");
      c.start("kw", "W", "Deeper");
      await held;
    },
  });
  await host.send(id, "go");
  await until(() => infoOf(chat.messages, "W")?.status === "running");
  await host.stop(id);
  await until(() => chat.status === "ready");
  // The chat stopped reading the stream, so the records stay as last written; none of the host's drives them any more, and each reads as stopped.
  for (const run of ["X", "Y", "W"]) {
    const found = subagentRun(chat.messages, run);
    expect(found && statusOf(found, false)).toBe("stopped");
  }
  await sleep(100);
  expect(woken(chat.messages)).toEqual([]);
  expect(host.sessions().find((session) => session.id === id)?.background).toBeFalsy();
});

test("a subagent that goes on after the turn keeps the subagents it starts then, and they stay with their parent", async () => {
  const { host, id, chat } = await scripted({
    go(c) {
      c.spawn("X", "Plan", true);
      c.start("kx", "X", "Plan", true);
      c.returned("X");
      // A foreground subagent of the background one, running when the main turn ends.
      c.spawnIn("X", "Y", "Dig");
      c.start("ky", "Y", "Dig");
      c.finish();
      // After the turn: the background subagent starts another, and both do their work.
      setTimeout(() => {
        c.spawnIn("X", "V", "Later");
        c.start("kv", "V", "Later");
        c.read("V", "rv");
      }, 20);
    },
  });
  await host.send(id, "go");
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  // The turn ended with X going on: its foreground subagent Y is not stopped by the main agent's turn ending.
  expect(statuses(chat.messages, "X", "Y")).toEqual(["running", "running"]);
  expect(host.sessions().find((session) => session.id === id)?.background).toBe(true);
  // A subagent it starts after the turn has a home too (its record and its steps), under X.
  await until(() => infoOf(chat.messages, "V") !== undefined);
  expect(infoOf(chat.messages, "V")?.parentRunId).toBe("X");
  await until(() => (subagentRun(chat.messages, "V")?.steps.length ?? 0) > 0);
});

test("subagents ending inside a running subagent do not wake the main agent; the subagent's own end does, once", async () => {
  const { host, id, chat } = await scripted({
    go(c) {
      c.spawn("X", "Plan", true);
      c.start("kx", "X", "Plan", true);
      c.returned("X");
      c.finish();
      void (async () => {
        await sleep(20);
        c.spawnIn("X", "Y", "Dig", true);
        c.start("ky", "Y", "Dig", true);
        c.spawnIn("X", "Z", "Check", true);
        c.start("kz", "Z", "Check", true);
        await sleep(20);
        // Both end while X, their parent, runs on: X is the agent's to hear of, not they.
        c.end("ky", "Y", "completed", "y report");
        c.end("kz", "Z", "failed", "z broke");
        await sleep(40);
        c.end("kx", "X", "completed", "x report");
        await sleep(40);
        await c.reply("All of them reported.");
      })();
    },
  });
  await host.send(id, "go");
  await until(() => chat.messages.length === 3 && chat.status === "ready" && !host.sessions().find((session) => session.id === id)?.background);
  const marks = woken(chat.messages);
  expect(marks.length).toBe(1);
  expect(marks[0].runs.map(({ toolCallId, status }) => [toolCallId, status])).toEqual([["X", "done"]]);
  expect(statuses(chat.messages, "X", "Y", "Z")).toEqual(["done", "done", "failed"]);
});

test("a subagent that ended before its subagents leaves them stopped, and what they report later is theirs", async () => {
  const { host, id, chat } = await scripted({
    go(c) {
      c.spawn("X", "Plan", true);
      c.start("kx", "X", "Plan", true);
      c.returned("X");
      c.finish();
      void (async () => {
        await sleep(20);
        c.spawnIn("X", "Y", "Dig");
        c.start("ky", "Y", "Dig");
        await sleep(20);
        c.end("kx", "X", "completed", "x report");
        await sleep(20);
        await c.reply("X reported.");
      })();
    },
  });
  await host.send(id, "go");
  await until(() => chat.messages.length === 3 && chat.status === "ready");
  expect(statuses(chat.messages, "X", "Y")).toEqual(["done", "stopped"]);
  expect(woken(chat.messages)[0].runs.map(({ toolCallId }) => toolCallId)).toEqual(["X"]);
});
