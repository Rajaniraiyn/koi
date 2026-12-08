// The ledger of a session's subagent runs (`subagentRuns`): the one place a run's place in the tree decides what its end,
// its turn's end and a wake mean. Fed with `koi-subagent` events as an adapter sends them.
import { expect, test } from "nsh/test";
import type { SubagentEvent } from "../harness/define";
import { type EndedRun, subagentRuns } from "./chunks";
import type { AgentChunk, Subagent } from "./messages";

const event = (toolCallId: string, change: Partial<Subagent> = {}): SubagentEvent => ({ type: "koi-subagent", toolCallId, ...change });

/** A ledger with one open turn; `written` is every record written, by run. */
function ledger() {
  const written = new Map<string, Subagent>();
  const outside: [string, Subagent][] = [];
  const ended: EndedRun[] = [];
  const keep = (chunks: AgentChunk[]) => chunks.forEach((chunk) => chunk.type === "data-subagent" && chunk.id && written.set(chunk.id, chunk.data));
  const runs = subagentRuns((run, chunks) => chunks.forEach((chunk) => chunk.type === "data-subagent" && outside.push([run, chunk.data])), () => {}, (run) => ended.push(run));
  const turn = runs.turn(keep);
  const status = (id: string) => written.get(id)?.status;
  return { runs, turn, written, outside, ended, status };
}

test("a run's parent is set when it starts and never moved; a run is never its own ancestor", () => {
  const { turn, written } = ledger();
  turn.change(event("A", { status: "running" }));
  turn.change(event("B", { status: "running", parentRunId: "A" }));
  turn.change(event("B", { parentRunId: "Z", summary: "later" }));
  turn.change(event("A", { parentRunId: "B" }));
  turn.change(event("C", { parentRunId: "C" }));
  expect(written.get("B")).toMatchObject({ parentRunId: "A", summary: "later" });
  expect(written.get("A")?.parentRunId).toBeUndefined();
  expect(written.get("C")?.parentRunId).toBeUndefined();
});

test("a run that ends stops the runs under it that still run, at any depth, and never its parent or its siblings", () => {
  const { turn, status, ended } = ledger();
  turn.change(event("A", { background: true }));
  turn.change(event("B", { parentRunId: "A" }));
  turn.change(event("C", { parentRunId: "B" }));
  turn.change(event("S", { parentRunId: "A" }));
  turn.change(event("D", { parentRunId: "B", status: "done" }));
  turn.change(event("B", { status: "failed", error: "boom" }));
  expect(["A", "B", "C", "S", "D"].map(status)).toEqual(["running", "failed", "stopped", "running", "done"]);
  // The host stopped C: it is no one's wake.
  expect(ended).toEqual([]);
});

test("a background run under a run that finished goes on; one under a run that failed does not", () => {
  const { turn, status } = ledger();
  turn.change(event("A"));
  turn.change(event("Bg", { parentRunId: "A", background: true }));
  turn.change(event("Fg", { parentRunId: "A" }));
  turn.change(event("A", { status: "done" }));
  expect([status("Bg"), status("Fg")]).toEqual(["running", "stopped"]);
  turn.change(event("X"));
  turn.change(event("Xg", { parentRunId: "X", background: true }));
  turn.change(event("X", { status: "failed" }));
  expect(status("Xg")).toBe("stopped");
});

test("a turn's end keeps a background run and what runs under it, and stops the rest", () => {
  const { turn, status, runs, outside } = ledger();
  turn.change(event("A", { background: true }));
  turn.change(event("B", { parentRunId: "A" }));
  turn.change(event("C", { parentRunId: "B" }));
  turn.change(event("F"));
  turn.change(event("G", { parentRunId: "F" }));
  turn.settle(true);
  expect(["A", "B", "C", "F", "G"].map(status)).toEqual(["running", "running", "running", "stopped", "stopped"]);
  expect(runs.live()).toBe(true);
  // Their news goes out of turn now, to where they are.
  runs.news(event("C", { summary: "still at it" }));
  expect(outside.map(([run]) => run)).toContain("C");
  // A run that starts then, under one of them, is written to the reply that holds its parent.
  runs.news(event("N", { parentRunId: "C" }));
  expect(outside.some(([run, data]) => run === "C" && data.parentRunId === "C")).toBe(true);
  // A run that is no one's, news of an unknown run, has nowhere to go.
  runs.news(event("Lost", { summary: "?" }));
  expect(outside.length).toBe(2);
});

test("a turn that did not finish stops everything it holds, background or not", () => {
  const { turn, status } = ledger();
  turn.change(event("A", { background: true }));
  turn.change(event("B", { parentRunId: "A", background: true }));
  turn.settle(false);
  expect([status("A"), status("B")]).toEqual(["stopped", "stopped"]);
});

test("only a background run whose agent ended it, with no run above it still going, is the agent's to hear of", () => {
  const { turn, ended } = ledger();
  turn.change(event("A", { background: true }));
  turn.change(event("B", { parentRunId: "A", background: true }));
  turn.change(event("C", { parentRunId: "B", background: true }));
  turn.change(event("C", { status: "done" }));
  turn.change(event("B", { status: "done" }));
  expect(ended).toEqual([]);
  turn.change(event("A", { status: "done", result: "all in" }));
  expect(ended).toMatchObject([{ toolCallId: "A", name: "Subagent", status: "done", report: "all in" }]);
});

test("a background run that ends after its parent did is the agent's to hear of; one that ends inside a running parent is not", () => {
  const { turn, ended, runs, status } = ledger();
  turn.change(event("A"));
  turn.change(event("B", { parentRunId: "A", background: true }));
  turn.change(event("A", { status: "done" }));
  expect(status("B")).toBe("running");
  turn.change(event("B", { status: "done" }));
  expect(ended.map((run) => run.toolCallId)).toEqual(["B"]);
  turn.change(event("A2"));
  turn.change(event("B2", { parentRunId: "A2", background: true }));
  turn.change(event("B2", { status: "done" }));
  expect(ended.map((run) => run.toolCallId)).toEqual(["B"]);
  expect(runs.running("A2")).toBe(true);
});

test("stopping the session stops the whole tree once, silently", () => {
  const { runs, turn, status, ended } = ledger();
  turn.change(event("A", { background: true }));
  turn.change(event("B", { parentRunId: "A" }));
  runs.stopAll("The session closed");
  expect([status("A"), status("B")]).toEqual(["stopped", "stopped"]);
  expect(ended).toEqual([]);
});
