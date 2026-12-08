import { expect, test } from "nsh/test";
import { type AgentMessage, type Subagent, statusOf, subagentRun } from "../host/messages";
import { foldTurn } from "./fold";
import { agentStatus } from "./agents";

const agent = (info: Partial<Subagent>): AgentMessage => ({
  id: "r",
  role: "assistant",
  parts: [
    { type: "tool-Agent", toolCallId: "a1", state: "output-available", input: {}, output: {} } as AgentMessage["parts"][number],
    { type: "data-subagent", id: "a1", data: { status: "running", startedAt: 1, ...info } },
  ],
});
const run = (info: Partial<Subagent>) => {
  const found = subagentRun([agent(info)], "a1");
  if (!found) throw new Error("no run");
  return found;
};

test("a running run is live while the host drives it, and otherwise stopped or, for a background run, lost", () => {
  expect(statusOf(run({}), true)).toBe("running");
  expect(statusOf(run({}), false)).toBe("stopped");
  expect(statusOf(run({ background: true }), true)).toBe("running");
  expect(statusOf(run({ background: true }), false)).toBe("lost");
  expect(statusOf(run({ background: true, status: "done" }), false)).toBe("done");
  // A run whose channel is gone reads as any agent out of reach.
  expect(agentStatus(run({ background: true }), false)).toBe("unreachable");
});

test("a reply's agents are one group outside the tool groups, however they ended", () => {
  const shown = (info: Partial<Subagent>) => foldTurn("t", [agent(info)], { live: false, showReasoning: true }).sections[0]?.blocks.flatMap((block) => (block.kind === "shown" ? [block.item.kind] : []));
  expect(shown({ background: true })).toEqual(["agents"]);
  expect(shown({ background: true, status: "done" })).toEqual(["agents"]);
  expect(shown({})).toEqual(["agents"]);
});
