import { expect, open, test } from "nsh/test";
import { lineCounts } from "./file-changes";
import { resolvePath, shortPath } from "../lib/path";
import { look } from "./tool-views";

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

test("a dynamic tool's disclosure and title do not serialize its output", () => {
  let serialized = false;
  const summary = look({
    type: "dynamic-tool", state: "output-available", toolCallId: "one", toolName: "mcp__docs__lookup", input: {},
    output: { toJSON() { serialized = true; return "result"; } },
  });
  expect(summary.title).toBe("docs: lookup");
  expect(summary.detail !== undefined).toBe(true);
  expect(serialized).toBe(false);
});

test("every other kind of call shows its result in its own view, and an error only as a short message", async () => {
  const app = await run("/tools");
  // A failed edit and MCP call stand alone, their messages without the CLI's tags.
  await app.waitFor("text:String to replace not found in file.");
  await app.waitFor("text:Connection closed");
  // The failed edit changed nothing: its path opens its file, with no diff to open and no line counts.
  expect(app.shows("role:link[Open src/a.ts in panel]")).toBe(true);
  expect(app.enabled("role:button[Edit src/a.ts]")).toBe(false);
  expect(app.shows("text:+1")).toBe(false);
  // The plans are one row, the latest plan, which opens in the plan panel; the one before it is gone.
  expect(app.count("role:button[Plan]")).toBe(1);
  expect(app.accessibility("role:button[Plan]")?.description).toBe("Opens in the plan panel");
  expect(app.shows("text:/Ship it/")).toBe(true);
  expect(app.shows("text:/Fixing the bug/")).toBe(false);
  // The rest are rows of their own: open each.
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

test("on a narrow phone a turn's summary and its rows' titles stay one line, cut short inside the padding", async () => {
  const app = await open("./session.preview.tsx", { platform: "android", width: 300 });
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "/tools");
  await app.press("role:button[Send]");
  const summary = "role:button[/^(Ran|Searched|Used|Read [0-9])/] >> nth=0";
  await app.waitFor(summary);
  await app.waitFor("text:Search the web: nsh terminal");
  // The thread's padding is 16 on each side.
  for (const title of [`${summary} >> text:/^(Ran|Searched|Used|Read)/`, "text:Search the web: nsh terminal", "text:Fetch https://example.com", "text:Search “TODO”"]) {
    const box = app.layout(title);
    if (!box) throw new Error(`no ${title}`);
    expect([title, box.x + box.width <= 300 - 16]).toEqual([title, true]);
    expect([title, box.height <= 24]).toEqual([title, true]);
  }
});
