import { expect, test } from "nsh/test";
import type { AgentMessage, AgentPart } from "../host/messages";
import { type Fold, foldTurn, type Section } from "./fold";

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
  expect(shape(section)).toEqual(["r:text:0"]);
});

test("consecutive calls form a group before the reply", () => {
  const [section] = fold([bash("1"), bash("2"), edit("3", "a.ts"), bash("4"), bash("5"), bash("6"), text("Done.")]).sections;
  expect(shape(section)).toEqual([["1", "2", "3", "4", "5", "6"], "r:text:6"]);
});

test("interim and final words both stay visible around their original work", () => {
  const [section] = fold([text("Let me look."), bash("1"), text("Found it."), text("It was the cache."), bash("2")]).sections;
  expect(shape(section)).toEqual(["r:text:0", ["1"], "r:text:2", "r:text:3", ["2"]]);
});

test("steps following an answer stay below it", () => {
  const [section] = fold([bash("1"), text("Done."), bash("2"), bash("3")]).sections;
  expect(shape(section)).toEqual([["1"], "r:text:1", ["2", "3"]]);
});

test("a call waiting for approval shows, with the words before it; answered, only the call joins the activity group", () => {
  const [waiting] = fold([bash("1"), text("I need to run this."), bash("2", "approval-requested")], true).sections;
  expect(shape(waiting)).toEqual([["1"], "r:text:1", "2"]);
  const [answered] = fold([bash("1"), text("I need to run this."), bash("2"), text("Done.")]).sections;
  expect(shape(answered)).toEqual([["1"], "r:text:1", ["2"], "r:text:3"]);
});

test("the latest plan stays at the first plan's place as its own row", () => {
  const [section] = fold([todo("p1", ["in_progress", "pending"]), bash("1"), todo("p2", ["completed", "in_progress"]), todo("p3", ["completed", "completed"]), text("Done.")]).sections;
  expect(shape(section)).toEqual(["plan:p1", ["1"], "r:text:4"]);
  const first = section.blocks[0];
  const plan = first.kind === "shown" ? first.item : undefined;
  expect(plan?.kind === "plan" && plan.plan.todos.map((each) => each.status)).toEqual(["completed", "completed"]);
});

test("a steer starts a section of its own, with its own summary and reply", () => {
  const sections = fold([bash("1"), text("First."), steer("s", "also this"), bash("2"), bash("3"), text("Second.")]).sections;
  expect(sections.map((section) => section.key)).toEqual(["t", "t:steer:s"]);
  expect(sections.map(shape)).toEqual([[["1"], "r:text:1"], [["2", "3"], "r:text:5"]]);
  expect(sections[1].steer?.text).toBe("also this");
  // A steer's files are its own, drawn over its words as a prompt's are.
  const shot = { type: "file" as const, mediaType: "image/png", url: "data:image/png;base64,iVBORw0KGgo=", filename: "shot.png" };
  const [, shown] = fold([text("First."), { type: "steering-message", id: "f", parts: [shot, { type: "text", text: "like this" }] }]).sections;
  expect(shown.steer).toMatchObject({ text: "like this", files: [shot] });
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

test("the turn's files count distinct paths of finished edits and sum their lines", () => {
  const { files } = fold([edit("1", "a.ts"), edit("2", "a.ts"), edit("3", "b.ts"), edit("4", "c.ts", true), text("Done.")]);
  // Each edit turns one line into two: one removed, two added.
  expect(files).toEqual({ count: 2, added: 6, removed: 3 });
});

const ask = (state: "pending" | "answered" | "cancelled"): AgentPart => ({
  type: "data-question", id: "q1",
  data: { status: state, questions: [{ id: "a", header: "A", question: "Which?", options: [{ label: "x" }], multiSelect: false, allowCustom: false, required: true }] },
});
const askCall = (): AgentPart => ({ type: "tool-AskUserQuestion", toolCallId: "tu1", state: "input-available", input: { questions: [{ question: "Which?", header: "A", options: [{ label: "x", description: "x" }, { label: "y", description: "y" }], multiSelect: false }] } });

test("an agent's question stays where it was asked, in every state, outside the log of calls around it", () => {
  for (const state of ["pending", "answered", "cancelled"] as const) {
    const [section] = fold([bash("1"), ask(state), bash("2"), bash("3")]).sections;
    expect(shape(section)).toEqual([["1"], "r:question:q1", ["2", "3"]]);
  }
  // Even when the turn shows only what failed, or only its words.
  const quiet = foldTurn("t", [reply(bash("1"), ask("pending"), text("Waiting."))], { live: false, showReasoning: false, activity: "zen" });
  expect(shape(quiet.sections[0])).toEqual(["r:question:q1", "r:text:2"]);
});

test("Claude's AskUserQuestion call is the question's card once the reply has one, and a call with no card stays a row", () => {
  expect(shape(fold([askCall(), ask("pending")]).sections[0])).toEqual(["r:question:q1"]);
  expect(shape(fold([askCall()]).sections[0])).toEqual([["tu1"]]);
});
