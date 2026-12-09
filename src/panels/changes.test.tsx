import { expect, open, test } from "nsh/test";
import { patchFiles } from "../host/files";
import type { AgentPart } from "../host/messages";
import { patchLines, quoteOf } from "../conversation/file-changes";
import { turnPatch } from "./changes";

test("a turn's edits make one patch: each file once, failed calls left out", () => {
  const done = { state: "output-available", output: {} };
  // The parts as the adapters type them; only what `turnPatch` reads is filled in.
  const parts = [
    { type: "tool-edit", toolCallId: "1", ...done, input: { file_path: "/work/koi/src/a.ts", old_string: "one\ntwo", new_string: "one\n2\nthree" } },
    { type: "tool-edit", toolCallId: "2", ...done, input: { file_path: "/work/koi/src/a.ts", old_string: "x", new_string: "y" } },
    { type: "tool-edit", toolCallId: "3", state: "output-error", errorText: "not found", input: { file_path: "/work/koi/src/c.ts", old_string: "a", new_string: "b" } },
    { type: "tool-write", toolCallId: "4", ...done, input: { file_path: "/work/koi/notes.md", content: "hi\nthere\n" } },
    {
      type: "tool-fileChange",
      toolCallId: "5",
      ...done,
      input: {
        changes: [
          { path: "/work/koi/b.ts", kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-x\n+y\n" },
          { path: "/work/koi/new.ts", kind: { type: "add" }, diff: "made\n" },
          { path: "/work/koi/old.ts", kind: { type: "delete" }, diff: "was\nhere\n" },
          { path: "/work/koi/from.ts", kind: { type: "update", move_path: "/work/koi/to.ts" }, diff: "--- a/from.ts\n+++ b/to.ts\n@@ -2 +2 @@\n-p\n+q\n" },
        ],
      },
    },
  ] as unknown as AgentPart[];
  const patch = turnPatch(parts, "/work/koi");
  expect(patchFiles(patch)).toEqual([
    { path: "src/a.ts", status: "modified", binary: false, added: 4, deleted: 3 },
    { path: "notes.md", status: "modified", binary: false, added: 2, deleted: 0 },
    { path: "b.ts", status: "modified", binary: false, added: 1, deleted: 1 },
    { path: "new.ts", status: "added", binary: false, added: 1, deleted: 0 },
    { path: "old.ts", status: "deleted", binary: false, added: 0, deleted: 2 },
    { path: "to.ts", oldPath: "from.ts", status: "renamed", binary: false, added: 1, deleted: 1 },
  ]);
  // Two edits of a file are two hunks of it, one after the other.
  expect(patch).toContain("@@ -1,2 +1,3 @@\n-one\n-two\n+one\n+2\n+three\n@@ -5,1 +5,1 @@\n-x\n+y\n");
});

const app = () => open("./changes.preview.tsx", { platform: "linux", width: 1600, height: 1000 });

test("the changes panel lists the workspace's files with their status and counts, and shows their diff", async () => {
  const shown = await app();
  await shown.waitFor("id:wide >> text:5 files");
  for (const path of ["gone.txt", "logo.bin", "new.md", "src/a.ts", "fresh.txt"]) await shown.waitFor(`id:wide >> role:button[${path}]`);
  // Side by side where it is wide, never where it is narrow.
  await shown.press("id:wide >> role:radio[Split]");
  await shown.waitFor("id:phone >> text:5 files");
  expect(shown.shows("id:phone >> role:radio[Split]")).toBe(false);
  // A file collapses under its header.
  await shown.press("id:wide >> role:button[Collapse src/a.ts]");
  await shown.waitFor("id:wide >> role:button[Expand src/a.ts]");
});

test("a folder in no repository, and a repository with no changes, each say so", async () => {
  const shown = await app();
  await shown.waitFor("id:plain >> text:Not a git repository");
  await shown.waitFor("id:clean >> text:No changes");
});

test("the changes are read again on Refresh and when a turn ends", async () => {
  const shown = await app();
  await shown.waitFor("id:phone >> text:5 files");
  // Each panel asked once: four.
  await shown.waitFor("text:Asked 4 times");
  await shown.press("id:plain >> role:button[Refresh]");
  await shown.waitFor("text:Asked 5 times");
  await shown.press("role:button[Run a turn]");
  // The session's two panels (here and on the mirror) read again.
  await shown.waitFor("text:Asked 7 times");
});

test("narrow, the file list above the diff is as tall as its rows; wide, it sits beside the diff", async () => {
  const shown = await app();
  await shown.waitFor("id:phone >> text:5 files");
  const list = shown.layout("id:phone >> label:Changed files");
  const row = shown.layout("id:phone >> role:button[src/a.ts]");
  expect(list?.height).toBe(5 * (row?.height ?? 0));
  // Wide, beside the diff; narrowed, above it again.
  const wide = shown.layout("id:wide >> label:Changed files");
  expect(wide?.width).toBe(240);
  await shown.setViewport(700, 1000);
  // Its border aside, the pane's whole width.
  await shown.waitUntil(() => shown.layout("id:wide >> label:Changed files")?.width === (shown.layout("id:wide")?.width ?? 0) - 2);
  expect(shown.shows("id:wide >> role:radio[Split]")).toBe(false);
});

test("lines selected in a patch quote with their file and their numbers there, split where the files change", () => {
  const patch = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -10,3 +10,4 @@ fn\n one\n-two\n+2\n three\n+four\n" +
    "diff --git a/new.md b/new.md\nnew file mode 100644\n--- /dev/null\n+++ b/new.md\n@@ -0,0 +1,2 @@\n+hi\n+there\n";
  const added = patchLines(patch, "new");
  expect(added.map(({ path, number }) => `${path}:${number}`)).toEqual(["src/a.ts:10", "src/a.ts:11", "src/a.ts:12", "src/a.ts:13", "new.md:1", "new.md:2"]);
  expect(patchLines(patch, "old").map(({ number, text }) => `${number} ${text}`)).toEqual(["10 one", "11 two", "12 three"]);
  expect(quoteOf(added.slice(2, 5), "new")).toBe("`src/a.ts:12-13`\n```ts\nthree\nfour\n```\n\n`new.md:1`\n```md\nhi\n```");
  // An excerpt has no numbers; a fence outgrows the backticks in the code.
  expect(quoteOf([{ path: "b.md", text: "```x```" }], "old")).toBe("`b.md` (before the change)\n````md\n```x```\n````");
});
