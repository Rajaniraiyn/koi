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
