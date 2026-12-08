// Subagents that start subagents, as Claude's CLI reports them (fake messages, never a real CLI): a subagent's message
// carries the `parent_tool_use_id` of the Agent call that started it, so a run started by a subagent is that subagent's.
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { subagentSteps } from "./claude-subagents";
import { isSubagentEvent, nestedParent, type SubagentEvent } from "./define";

function cli() {
  const parts: HarnessV1StreamPart[] = [];
  const steps = subagentSteps((part) => parts.push(part), new Map());
  const agent = (description: string) => ({ description, subagent_type: "general", prompt: `Do ${description}` });
  return {
    parts,
    steps,
    /** Agent calls: the main agent's (`parent` none) or a subagent's. */
    call(id: string, description: string, parent?: string) {
      if (parent) steps.said(parent, `u-${id}`, [{ type: "tool_use", id, name: "Agent", input: agent(description) }]);
      else steps.started(id, "Agent", agent(description));
      steps.task({ subtype: "task_started", task_id: `k-${id}`, tool_use_id: id, description });
    },
    read: (parent: string, id: string) => steps.said(parent, `r-${id}`, [{ type: "tool_use", id, name: "Read", input: { file_path: `/${id}` } }]),
    runs: (): SubagentEvent[] => parts.flatMap((part) => (part.type === "raw" && isSubagentEvent(part.rawValue) ? [part.rawValue] : [])),
    stepsOf: () => parts.flatMap((part) => (part.type === "tool-call" ? [[part.toolCallId, nestedParent(part)]] : [])),
  };
}

test("an Agent call of a subagent is a run whose parent is that subagent, to any depth; its steps are its own", () => {
  const c = cli();
  c.call("X", "Plan");
  c.call("Y", "Dig", "X");
  c.call("Z", "Check", "X");
  c.call("W", "Deeper", "Y");
  c.read("W", "rw");
  c.read("Y", "ry");
  const started = c.runs().filter((run) => run.status === "running" && run.prompt);
  expect(started.map(({ toolCallId, parentRunId }) => [toolCallId, parentRunId])).toEqual([["X", undefined], ["Y", "X"], ["Z", "X"], ["W", "Y"]]);
  // A call is a step of the run that made it; the main agent's own has no parent.
  expect(c.stepsOf()).toEqual([["Y", "X"], ["Z", "X"], ["W", "Y"], ["rw", "W"], ["ry", "Y"]]);
});

test("a task's end is its own run's alone: killed, failed or done, nothing above or beside it changes", () => {
  const c = cli();
  c.call("X", "Plan");
  c.call("Y", "Dig", "X");
  c.call("Z", "Check", "X");
  c.steps.task({ subtype: "task_updated", task_id: "k-Y", patch: { status: "killed" } });
  c.steps.task({ subtype: "task_notification", task_id: "k-Z", status: "failed", summary: "", output_file: "" });
  // Y's Agent call comes back as the error of a subagent's stopped call.
  c.steps.answered("X", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "Y", content: "stopped", is_error: true }] } });
  const ends = c.runs().filter((run) => run.status && run.status !== "running").map(({ toolCallId, status }) => [toolCallId, status]);
  expect(ends).toEqual([["Y", "stopped"], ["Z", "failed"], ["Y", "failed"]]);
});

test("a subagent's call that asks first goes under the subagent whose task asks, and the Agent call it makes keeps its parent", () => {
  const c = cli();
  c.call("X", "Plan");
  c.call("Y", "Dig", "X");
  c.steps.asking("Bash", { command: "ls" }, "b1", "k-Y");
  c.steps.asking("Agent", agentInput(), "V", "k-Y");
  function agentInput() {
    return { description: "Verify", subagent_type: "general", prompt: "Do verify" };
  }
  expect(c.stepsOf()).toEqual([["Y", "X"], ["b1", "Y"], ["V", "Y"]]);
  expect(c.runs().find((run) => run.toolCallId === "V" && run.prompt)?.parentRunId).toBe("Y");
});

test("the CLI going stops each background run still going, whatever depth it is at", () => {
  const c = cli();
  c.call("X", "Plan");
  c.call("Y", "Dig", "X");
  c.steps.task({ subtype: "task_started", task_id: "k-X", tool_use_id: "X", description: "Plan", is_backgrounded: true });
  c.steps.task({ subtype: "task_started", task_id: "k-Y", tool_use_id: "Y", description: "Dig", is_backgrounded: true });
  c.steps.abandon("Claude Code exited");
  expect(c.runs().filter((run) => run.status === "stopped").map((run) => run.toolCallId).sort()).toEqual(["X", "Y"]);
});
