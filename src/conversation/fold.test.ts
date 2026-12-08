import { expect, test } from "nsh/test";
import type { AgentMessage, AgentPart } from "../host/messages";
import { type Fold, foldTurn, type Section, summaryLine } from "./fold";

function bash(id: string, state: "output-available" | "input-available" | "approval-requested" = "output-available"): AgentPart {
  const input = { command: "ls" };
  if (state === "input-available") return { type: "tool-bash", toolCallId: id, state, input };
  if (state === "approval-requested") return { type: "tool-bash", toolCallId: id, state, input, approval: { id: `a${id}` } };
  return { type: "tool-bash", toolCallId: id, state, input, output: { stdout: "", stderr: "", interrupted: false } };
}
function edit(id: string, path: string, failed = false): AgentPart {
  const input = { file_path: path, old_string: "a", new_string: "b\nc" };
  if (failed) return { type: "tool-edit", toolCallId: id, state: "output-error", input, errorText: "String to replace not found" };
  return { type: "tool-edit", toolCallId: id, state: "output-available", input, output: { filePath: path, oldString: "a", newString: "b\nc", originalFile: "a", structuredPatch: [], userModified: false, replaceAll: false } };
}
const text = (value: string, state: "done" | "streaming" = "done"): AgentPart => ({ type: "text", text: value, state });
const thinking = (value: string): AgentPart => ({ type: "reasoning", text: value, state: "done" });
const todo = (id: string, statuses: ("pending" | "in_progress" | "completed")[]): AgentPart => ({
  type: "tool-TodoWrite",
  toolCallId: id,
  state: "output-available",
  input: { todos: statuses.map((status, n) => ({ content: `Step ${n}`, activeForm: `Doing ${n}`, status })) },
  output: { oldTodos: [], newTodos: [] },
});
const steer = (id: string, words: string): AgentPart => ({ type: "steering-message", id, parts: [{ type: "text", text: words }] });
const reply = (...parts: AgentPart[]): AgentMessage => ({ id: "r", role: "assistant", parts });

const fold = (parts: AgentPart[], live = false, before?: Fold) => foldTurn("t", [reply(...parts)], { live, showReasoning: true }, before);
/** A section's blocks: a log as its item keys, a shown item as its key. */
const shape = (section: Section) => section.blocks.map((block) => (block.kind === "log" ? block.items.map((item) => item.key) : block.key));

test("a turn of words alone has no summary: nothing folds", () => {
  const [section] = fold([text("Hello.")]).sections;
  expect(section.logged).toBe(0);
  expect(shape(section)).toEqual(["r:text:0"]);
});

test("calls fold under one summary, then the reply; the summary says how long and how many steps", () => {
  const [section] = fold([bash("1"), bash("2"), edit("3", "a.ts"), bash("4"), bash("5"), bash("6"), text("Done.")]).sections;
  expect(shape(section)).toEqual([["1", "2", "3", "4", "5", "6"], "r:text:6"]);
  expect(summaryLine(section.facts, { first: true, durationMs: 130_000 }).sentence).toBe("Worked for 2m 10s · 6 steps");
  expect(summaryLine(section.facts, { first: true }).sentence).toBe("Worked · 6 steps");
});

test("interim and final words both stay visible around their original work", () => {
  const [section] = fold([text("Let me look."), bash("1"), text("Found it."), text("It was the cache."), bash("2")]).sections;
  expect(shape(section)).toEqual(["r:text:0", ["1"], "r:text:2", "r:text:3", ["2"]]);
  expect(section.facts).toEqual({ steps: 2, failed: 0, denied: 0, thoughts: 0 });
  // Thoughts and words alone: the agent thought.
  const [mused] = fold([thinking("Hmm"), text("A."), thinking("Yes"), text("B.")]).sections;
  expect(summaryLine(mused.facts, { first: true, durationMs: 12_000 }).sentence).toBe("Thought for 12s");
});

test("steps following an answer stay below it", () => {
  const [section] = fold([bash("1"), text("Done."), bash("2"), bash("3")]).sections;
  expect(shape(section)).toEqual([["1"], "r:text:1", ["2", "3"]]);
  expect(section.logged).toBe(3);
});

test("a call waiting for approval shows, with the words before it; answered, only the call joins the activity group", () => {
  const [waiting] = fold([bash("1"), text("I need to run this."), bash("2", "approval-requested")], true).sections;
  expect(shape(waiting)).toEqual([["1"], "r:text:1", "2"]);
  const [answered] = fold([bash("1"), text("I need to run this."), bash("2"), text("Done.")]).sections;
  expect(shape(answered)).toEqual([["1"], "r:text:1", ["2"], "r:text:3"]);
});

test("plan writes are one log item, where the first was, with the latest plan; they are not steps", () => {
  const [section] = fold([todo("p1", ["in_progress", "pending"]), bash("1"), todo("p2", ["completed", "in_progress"]), todo("p3", ["completed", "completed"]), text("Done.")]).sections;
  expect(shape(section)).toEqual([["plan:p1", "1"], "r:text:4"]);
  const first = section.blocks[0];
  const plan = first.kind === "log" ? first.items[0] : undefined;
  expect(plan?.kind === "plan" && plan.plan.todos.map((each) => each.status)).toEqual(["completed", "completed"]);
  expect(section.facts.steps).toBe(1);
});

test("a steer starts a section of its own, with its own summary and reply", () => {
  const sections = fold([bash("1"), text("First."), steer("s", "also this"), bash("2"), bash("3"), text("Second.")]).sections;
  expect(sections.map((section) => section.key)).toEqual(["t", "t:steer:s"]);
  expect(sections.map(shape)).toEqual([[["1"], "r:text:1"], [["2", "3"], "r:text:5"]]);
  expect(sections[1].steer?.text).toBe("also this");
  expect(summaryLine(sections[1].facts, { first: sections[1].first }).sentence).toBe("Continued · 2 steps");
});

test("activity modes keep failures and approvals, and Zen keeps the reply before a steer", () => {
  const nonzero: AgentPart = { type: "tool-bash", toolCallId: "nonzero", state: "output-available", input: { command: "check" }, output: { output: "failed", exitCode: 1, status: "failed" } };
  const messages = [reply(text("Looking."), bash("done"), text("First."), steer("s", "also this"), text("Checking."), nonzero, bash("live", "input-available"), bash("ask", "approval-requested"))];
  const shown = (activity: "failures" | "quiet" | "zen") => foldTurn("t", messages, { activity, live: true, showReasoning: true }).sections.map(shape);
  expect(shown("failures")).toEqual([["r:text:0", "r:text:2"], ["r:text:4", "nonzero", "live", "ask"]]);
  expect(shown("quiet")).toEqual([["r:text:0", "r:text:2"], ["r:text:4", "nonzero", "ask"]]);
  expect(shown("zen")).toEqual([["r:text:2"], ["nonzero", "ask"]]);
  const latest = { ...reply(text("Let me check."), thinking("Checking"), text("Done."), text("It works.")), id: "latest" };
  const { sections } = foldTurn("t", [reply(text("Earlier update.")), latest], { activity: "zen", live: false, showReasoning: false });
  expect(sections.map(shape)).toEqual([["latest:text:2", "latest:text:3"]]);
});

test("unfinished work remains in the same order as it settles", () => {
  const live = shape(fold([bash("1", "input-available"), text("Checking."), bash("2", "input-available")], true).sections[0]);
  expect(live).toEqual([["1"], "r:text:1", ["2"]]);
  expect(shape(fold([bash("1"), text("Checking."), bash("2")]).sections[0])).toEqual(live);
  expect(foldTurn("t", [], { live: true, showReasoning: true }).sections.map((section) => section.key)).toEqual(["t"]);
  expect(foldTurn("t", [], { live: false, showReasoning: true }).sections).toEqual([]);
});

test("given the fold made before, unchanged items, blocks and sections are the same objects", () => {
  const call = bash("1");
  const words = text("Hel", "streaming");
  const before = fold([call, words], true);
  const after = fold([call, text("Hello", "streaming")], true, before);
  const [was, now] = [before.sections[0], after.sections[0]];
  expect(now).not.toBe(was);
  expect(now.blocks[0]).toBe(was.blocks[0]);
  expect(now.blocks[1]).not.toBe(was.blocks[1]);
  // Nothing changed: the same fold.
  expect(fold([call, words], true, before)).toBe(before);
});

test("the summary keeps failures in every room, and leaves denials out when compact", () => {
  const facts = { steps: 4, failed: 1, denied: 2, thoughts: 0, said: 0 };
  expect(summaryLine(facts, { first: true }).sentence).toBe("Worked · 4 steps · 2 denied · 1 failed");
  expect(summaryLine(facts, { first: true, compact: true }).sentence).toBe("Worked · 4 steps · 1 failed");
  expect(summaryLine(facts, { first: true, live: true, seconds: 42 }).clause).toBe("Working for 42s");
  expect(summaryLine(facts, { first: true, live: true, waiting: true }).clause).toBe("Waiting for you");
});

test("the turn's files count distinct paths of finished edits and sum their lines", () => {
  const { files } = fold([edit("1", "a.ts"), edit("2", "a.ts"), edit("3", "b.ts"), edit("4", "c.ts", true), text("Done.")]);
  // Each edit turns one line into two: one removed, two added.
  expect(files).toEqual({ count: 2, added: 6, removed: 3 });
});
