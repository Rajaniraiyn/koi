import { expect, test } from "nsh/test";
import { type AgentMessage, type Subagent, statusOf, subagentRun } from "../host/messages";
import { foldTurn } from "./fold";
import { subagentStates } from "./runs";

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
  expect(subagentStates.lost).toBe("Connection lost");
});

test("a background run that still runs stays out of a tool group; a lost or stopped one does not", () => {
  const pinned = (info: Partial<Subagent>) =>
    foldTurn("t", [agent(info)], { live: false, showReasoning: true }).sections[0]?.blocks.some((block) => block.kind === "shown") ?? false;
  expect(pinned({ background: true })).toBe(true);
  expect(pinned({ background: true, status: "done" })).toBe(false);
  expect(pinned({})).toBe(false);
});
