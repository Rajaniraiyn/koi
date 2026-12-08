import { expect, test } from "nsh/test";
import type { AgentPart } from "../host/messages";
import { summary } from "./work";
import { segments } from "./segments";

const bash = (id: string, state = "output-available") => ({ type: "tool-bash", toolCallId: id, state, input: { command: "ls" }, output: { stdout: "", stderr: "", interrupted: false } });
const edit = (id: string, path: string) => ({ type: "tool-edit", toolCallId: id, state: "output-available", input: { file_path: path, old_string: "a", new_string: "b" }, output: {} });
const text = (value: string) => ({ type: "text", text: value, state: "done" });
const parts = (...list: object[]) => list as AgentPart[];

test("calls fold into groups between words, and an approval stands alone", () => {
  const all = segments(parts(bash("1"), edit("2", "a.ts"), edit("3", "a.ts"), text("Done."), bash("4", "approval-requested"), bash("5")));
  expect(all.map((segment) => (segment.kind === "work" ? segment.steps.length : "text"))).toEqual([3, "text", 1, 1]);
});

test("a group's summary counts commands and distinct files, then other tools", () => {
  const [group] = segments(parts(bash("1"), bash("2"), edit("3", "a.ts"), edit("4", "a.ts"), edit("5", "b.ts"), { type: "tool-read", toolCallId: "6", state: "output-available", input: { file_path: "c.ts" }, output: {} }));
  expect(group.kind === "work" && summary(group.steps)).toBe("Ran 2 commands, changed 2 files and used 1 other tool");
});

const under = (parent: string, part: object) => ({ ...part, callProviderMetadata: { koi: { parentToolCallId: parent } } });

test("a subagent's steps are its own, not the main agent's, save a call of its waiting for approval", () => {
  const agent = { type: "tool-Agent", toolCallId: "a", state: "input-available", input: { description: "Look", prompt: "Look around" } };
  const list = parts(text("Asking."), agent, under("a", bash("1")), under("a", { ...text("Found it."), providerMetadata: { koi: { parentToolCallId: "a" } } }), under("a", bash("2", "approval-requested")), bash("3"));
  // The main agent's: its words, the reply's agents (the subagent's group), its call waiting, then its own command.
  expect(segments(list).map((segment) => (segment.kind === "work" ? segment.steps.map((step) => ("toolCallId" in step ? step.toolCallId : "")) : segment.kind))).toEqual(["text", "agents", ["2"], ["3"]]);
  // The subagent's: its steps alone.
  expect(segments(list, "a").map((segment) => (segment.kind === "work" ? segment.steps.length : segment.kind))).toEqual([1, "text", 1]);
});

test("segments are keyed by their first part, so a streamed word or a new call never renames the others", () => {
  const first = parts(bash("1"), text("Hel"));
  const later = parts(bash("1"), bash("2"), text("Hello, world"));
  expect(segments(first).map((segment) => segment.key)).toEqual(["work:1", "text:1"]);
  // The second call joins the first's group; the words moved on a part but are the same words.
  expect(segments(later).map((segment) => segment.key)).toEqual(["work:1", "text:2"]);
  expect(segments(parts(text("a"), text("b"))).map((segment) => segment.key)).toEqual(["text:0", "text:1"]);
});

test("given the segments made before, those whose parts are the same are the same segments", () => {
  const read = bash("1");
  const words = text("Hel");
  const before = segments(parts(read, words));
  // The chat shares what a chunk did not change: the call is the same part, the words are a new one.
  const after = segments(parts(read, { ...words, text: "Hello" }), undefined, before);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  expect(after[1].kind === "text" && after[1].text).toBe("Hello");
  // Nothing changed: nothing is new.
  expect(segments(parts(read, words), undefined, before).every((segment, index) => segment === before[index])).toBe(true);
});
