import { expect, open, test } from "nsh/test";

// The flood harness streams a long reply fast (`stream.preview.tsx`): a few words every 10 ms, Markdown and tool calls.

test("a long, fast reply arrives whole, and its last words show once it ends", async () => {
  const app = await open("./stream.preview.tsx", { platform: "macos", storage: { flood: "1500,10,150,400" } });
  await app.waitFor("label:Prompt");
  await app.press("role:button[Go]");
  await app.waitUntil(() => !!app.storage().result, { timeout: 60_000 });
  const result = JSON.parse(app.storage().result);
  expect(result).toEqual({ ...result, complete: true });
  // The last words, at the end of the conversation it follows.
  const last = "text:/files1499$/";
  await app.waitFor(last);
  const words = app.layout(last);
  const list = app.layout("id:conversation");
  if (!words || !list) throw new Error("no layout");
  expect(words.y + words.height).toBeLessThanOrEqual(list.y + list.height);
  expect(words.y).toBeGreaterThanOrEqual(list.y);
  // Its 19 calls and the words between them fold under one summary: closed, no row of theirs is made.
  await app.waitFor("role:button[/^Worked/]");
  expect(app.count("role:button[/^(Read src|bun test)/]")).toBe(0);
});

test("while it streams, a tool row keeps its view: its hover card stays and it opens on a press", async () => {
  const app = await open("./stream.preview.tsx", { platform: "macos", storage: { flood: "3000,10,150,400" } });
  await app.waitFor("label:Prompt");
  await app.press("role:button[Go]");
  // While it works its steps fold under the working line: opened, they show as they come.
  await app.press("role:button[/^Working for/]");
  await app.waitFor("role:button[Read src/file0.ts]");
  await app.hover("role:button[Read src/file0.ts]");
  await app.waitFor("text:/^\\/work\\/src\\/file0\\.ts$/");
  // More words come; the row under the pointer is the same view, so its card stays open.
  await app.wait(400);
  expect(app.shows("text:/^\\/work\\/src\\/file0\\.ts$/")).toBe(true);
  await app.waitFor("role:button[bun test 1]");
  await app.press("role:button[bun test 1]");
  await app.wait(300);
  expect(app.shows("label:Command output")).toBe(true);
  expect(app.storage().result).toBeUndefined(); // all while it streamed
});
