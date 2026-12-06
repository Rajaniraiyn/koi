import { expect, test } from "nsh/test";
import type { AgentPart } from "../host/messages";
import { segments, summary } from "./work";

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
  // The main agent's: its words, the subagent's call alone, its call waiting, then its own command.
  expect(segments(list).map((segment) => (segment.kind === "work" ? segment.steps.map((step) => ("toolCallId" in step ? step.toolCallId : "")) : segment.kind))).toEqual(["text", ["a"], ["2"], ["3"]]);
  // The subagent's: its steps alone.
  expect(segments(list, "a").map((segment) => (segment.kind === "work" ? segment.steps.length : segment.kind))).toEqual([1, "text", 1]);
});
