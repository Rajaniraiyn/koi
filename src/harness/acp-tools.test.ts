// ACP's tool kinds, mapped in one table to the tools Koi's views draw, and what the views then say of each.
import { expect, test } from "nsh/test";
import type { ToolPart } from "../host/messages";
import { countsOf } from "../conversation/file-changes";
import { look } from "../conversation/tool-views";
import { acpCall, acpKinds, acpReady, acpResult } from "./acp-tools";

const tool = (kind: string | undefined, rest: Record<string, unknown> = {}) => ({ toolCallId: "t", kind, ...rest });

test("each ACP kind is a tool of the views, or a dynamic one with the table's verb; a kind the table does not know is `other`", () => {
  const cases: [string, Record<string, unknown>, string, boolean, Record<string, unknown>][] = [
    ["execute", { title: "Run tests", rawInput: { command: "bun test" } }, "bash", false, { command: "bun test" }],
    ["execute", { title: "bun test" }, "bash", false, { command: "bun test" }],
    ["read", { title: "Read", locations: [{ path: "/w/a.ts" }] }, "read", false, { file_path: "/w/a.ts" }],
    ["read", { rawInput: { filePath: "/w/b.ts" } }, "read", false, { file_path: "/w/b.ts" }],
    ["edit", { rawInput: { filePath: "/w/a.ts", oldString: "a", newString: "b" } }, "edit", false, { file_path: "/w/a.ts", old_string: "a", new_string: "b" }],
    ["edit", { content: [{ type: "diff", path: "/w/new.ts", oldText: null, newText: "x\n" }] }, "write", false, { file_path: "/w/new.ts", content: "x\n" }],
    ["search", { title: "grep", rawInput: { pattern: "TODO", path: "src" } }, "grep", false, { pattern: "TODO", path: "src" }],
    ["fetch", { title: "Fetch", rawInput: { url: "https://x.dev" } }, "WebFetch", false, { url: "https://x.dev" }],
    ["delete", { locations: [{ path: "/w/old.ts" }] }, "acp:delete", true, { subject: "/w/old.ts" }],
    ["move", { rawInput: { from: "a", to: "b" } }, "acp:move", true, { subject: "a to b" }],
    ["think", { title: "Planning" }, "acp:think", true, { subject: "Planning" }],
    ["switch_mode", { title: "Plan mode" }, "acp:switch_mode", true, { subject: "Plan mode" }],
    ["other", { title: "Weird tool" }, "acp:other", true, { subject: "Weird tool" }],
    // A kind from a newer agent: kept by name, drawn as `other`.
    ["teleport", { title: "Beam up" }, "acp:teleport", true, { subject: "Beam up" }],
  ];
  for (const [kind, rest, name, dynamic, input] of cases) {
    const drawn = acpCall(tool(kind, rest));
    expect([kind, drawn.toolName, drawn.dynamic]).toEqual([kind, name, dynamic]);
    expect(drawn.input).toMatchObject(input);
  }
  // No kind at all.
  expect(acpCall(tool(undefined, { title: "Something" }))).toMatchObject({ toolName: "acp:other", dynamic: true });
  expect(Object.keys(acpKinds).sort()).toEqual(["delete", "edit", "execute", "fetch", "move", "other", "read", "search", "switch_mode", "think"]);
});

test("a call waits until the agent said what it is for; an edit until its diff; the end draws any", () => {
  expect(acpReady(tool("execute", { status: "pending" }))).toBe(false);
  expect(acpReady(tool("execute", { status: "pending", rawInput: { command: "ls" } }))).toBe(true);
  expect(acpReady(tool("execute", { status: "in_progress" }))).toBe(true);
  expect(acpReady(tool("execute"))).toBe(true);
  expect(acpReady(tool("edit", { status: "in_progress", title: "Edit" }))).toBe(false);
  expect(acpReady(tool("edit", { status: "in_progress", content: [{ type: "diff", path: "a", oldText: "x", newText: "y" }] }))).toBe(true);
  expect(acpReady(tool("edit", { status: "failed" }))).toBe(true);
});

test("a result is in the shape its view reads: a command's output and exit code, a read's text, a diff's file", () => {
  const run = tool("execute", { rawInput: { command: "false" }, rawOutput: { output: "boom\n", metadata: { exit: 2 } } });
  expect(acpResult(run, acpCall(run).native)).toEqual({ output: "boom\n", exitCode: 2 });
  const read = tool("read", { content: [{ type: "content", content: { type: "text", text: "hello" } }] });
  expect(acpResult(read, acpCall(read).native)).toBe("hello");
  const gone = tool("delete", { rawOutput: { removed: true } });
  expect(acpResult(gone, acpCall(gone).native)).toEqual({ removed: true });
});

/** The part the host's stream makes of a call and its result, as a view reads it. */
function part(kind: string, rest: Record<string, unknown>, result?: Record<string, unknown>): ToolPart {
  const first = tool(kind, rest);
  const drawn = acpCall(first);
  const done = { ...first, ...result };
  const output = result ? acpResult(done, drawn.native) : undefined;
  const base = { toolCallId: "t", input: drawn.input };
  const type = drawn.dynamic ? "dynamic-tool" : `tool-${drawn.toolName}`;
  const state = result ? { state: "output-available" as const, output } : { state: "input-available" as const };
  return JSON.parse(JSON.stringify({ type, toolName: drawn.toolName, ...base, ...state })) as ToolPart;
}

test("each kind is drawn with its own icon and a title from the call: the path, the command, the query", () => {
  const titles = [
    part("execute", { title: "Run tests", rawInput: { command: "bun test" } }, { status: "completed", rawOutput: "ok" }),
    part("read", { locations: [{ path: "/w/a.ts" }] }, { status: "completed", rawOutput: "const a = 1" }),
    part("edit", { rawInput: { filePath: "/w/a.ts", oldString: "a\n", newString: "b\nc\n" } }, { status: "completed" }),
    part("search", { rawInput: { pattern: "TODO" } }, { status: "completed", rawOutput: "a.ts:1" }),
    part("fetch", { rawInput: { url: "https://x.dev" } }, { status: "completed", rawOutput: "page" }),
    part("delete", { locations: [{ path: "/w/old.ts" }] }),
    part("move", { rawInput: { from: "a.ts", to: "b.ts" } }),
    part("think", { title: "Planning the change" }),
    part("switch_mode", { title: "Plan mode" }),
    part("other", { title: "Weird tool" }),
    part("teleport", { title: "Beam up" }),
  ].map((each) => look(each, "/w"));
  expect(titles.map(({ title }) => title)).toEqual([
    "bun test", "Read a.ts", "Edit a.ts", "Search “TODO”", "Fetch https://x.dev",
    "Delete /w/old.ts", "Move a.ts to b.ts", "Think Planning the change", "Switch mode Plan mode", "Weird tool", "Beam up",
  ]);
  // Never the bare kind, and each kind its own icon where the views have none for it.
  expect(titles.every(({ title }) => !["command", "tool", "other"].includes(title))).toBe(true);
  expect(new Set([titles[0].icon, titles[1].icon, titles[2].icon, titles[3].icon, titles[5].icon, titles[7].icon, titles[8].icon]).size).toBeGreaterThanOrEqual(6);
  // The command's output and the file's diff open under the row; the edit counts its lines.
  expect(titles[0].detail).toBeDefined();
  expect(titles[2].detail).toBeDefined();
  expect(countsOf(part("edit", { rawInput: { filePath: "/w/a.ts", oldString: "a\n", newString: "b\nc\n" } }, { status: "completed" }))).toEqual({ added: 2, removed: 1 });
});
