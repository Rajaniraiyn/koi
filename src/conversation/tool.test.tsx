import { expect, open, test } from "nsh/test";
import { lineCounts } from "./file-changes";
import { resolvePath, shortPath } from "./scope";

// The echo agent's `/exit` and `/tools` run each kind of call once, their results mapped by the real adapters.
const run = async (prompt: string) => {
  const app = await open("./session.preview.tsx", { platform: "macos", height: 1400 });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", prompt);
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  return app;
};
/** No text shows a result's data: no serialized JSON, no `[object Object]`. */
const noData = (texts: string[]) => expect(texts.filter((text) => /^\s*[{[]"|\[object Object\]|"exitCode"|<\/?tool_use_error>/.test(text))).toEqual([]);

test("a command that exits non-zero shows its output in the terminal, its exit code a quiet status", async () => {
  const app = await run("/exit");
  // Both agents' failed commands: their exit codes, no error, no data.
  await app.press("text:Ran 3 commands");
  await app.waitFor("text:Exit 2 >> nth=1");
  expect(app.shows("text:Exit 1")).toBe(true);
  expect(app.shows("text:Failed")).toBe(false);
  noData(app.texts());
  // Codex's: its output in the terminal.
  await app.press("role:button[make tsllvm]");
  await app.waitFor("label:Command output");
  // One with no output has nothing to open.
  expect(app.enabled("role:button[false]")).toBe(false);
});

test("every other kind of call shows its result in its own view, and an error only as a short message", async () => {
  const app = await run("/tools");
  // A failed edit and MCP call stand alone, their messages without the CLI's tags.
  await app.waitFor("text:String to replace not found in file.");
  await app.waitFor("text:MCP error -32000: Connection closed");
  // The plans are to-do lists.
  expect(app.shows("label:To-dos >> nth=1")).toBe(true);
  expect(app.shows("text:Fixing the bug")).toBe(true);
  expect(app.shows("text:Ship it")).toBe(true);
  // The rest fold into a group: open it, then each call.
  await app.press("text:Searched the code 2 times and searched the web 2 times");
  await app.waitFor("text:No matches");
  await app.press("role:button[Search “TODO”]");
  await app.waitFor("text:src/a.ts\nsrc/b.ts");
  await app.press("role:button[Search the web: nsh terminal]");
  await app.waitFor("text:Terminal docs");
  await app.press("role:button[Fetch https://example.com]");
  await app.waitFor("text:A short summary.");
  await app.press("role:button[Thought]");
  await app.waitFor("text:Looking around");
  expect(app.shows("text:**Looking around**")).toBe(false);
  await app.press("role:button[docs: lookup]");
  await app.waitFor("text:Terminal shows a command's output.");
  noData(app.texts());
});

test("a change counts the lines it adds and removes", () => {
  expect(lineCounts({ path: "a", oldValue: "a\nb\nc", newValue: "a\nB\nc\nd" })).toEqual({ added: 2, removed: 1 });
  expect(lineCounts({ path: "a", oldValue: "", newValue: "x\ny\n" })).toEqual({ added: 2, removed: 0 });
  expect(lineCounts({ path: "a", patch: "--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\n+more" })).toEqual({ added: 2, removed: 1 });
  // Paths: relative ones are in the workspace; a row says them from it.
  expect(resolvePath("src/a.ts", "/work")).toBe("/work/src/a.ts");
  expect(resolvePath("/etc/hosts", "/work")).toBe("/etc/hosts");
  expect(shortPath("/work/src/a.ts", "/work/")).toBe("src/a.ts");
  expect(shortPath("/workshop/a.ts", "/work")).toBe("/workshop/a.ts");
});
