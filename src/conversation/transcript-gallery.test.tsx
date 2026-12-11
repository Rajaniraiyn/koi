// The transcript's one row (`row.tsx`) across its patterns, over the gallery's mock turns: what a press opens, what a
// row says, and what no longer shows (buttons beside content, status said twice).
import { expect, open, test } from "nsh/test";

const start = async (sheet = "Rows") => {
  const app = await open("./transcript-gallery.preview.tsx", { platform: "macos", width: 900, height: 2400 });
  await app.waitFor("role:button[Rows]");
  if (sheet !== "Rows") await app.press(`role:button[${sheet}]`);
  return app;
};

test("a file's path in its row opens the file in the panels; the row's own press opens its detail", async () => {
  const app = await start();
  const row = "role:button[Read src/config.ts] >> nth=0";
  await app.waitFor(row);
  expect(app.accessibility(row)?.expanded).toBe(false);
  await app.press("text:src/config.ts >> nth=0");
  await app.waitFor("text:/^file:\/work\/src\/config\.ts/");
  expect(app.accessibility(row)?.expanded).toBe(false);
  await app.press(row);
  await app.waitFor("label:File contents");
  // No buttons beside the content: the path is the way to the file, the menu the rest.
  expect(app.shows("role:button[Open]")).toBe(false);
  expect(app.shows("role:button[View diff]")).toBe(false);
});

test("a failed edit shows its error under it, and nothing of what it tried", async () => {
  const app = await start();
  await app.waitFor("text:String to replace not found in file.");
  expect(app.shows("text:Failed")).toBe(true);
  // Its title says it once; it opens to nothing.
  expect(app.enabled("role:button[Edit src/loader.ts] >> nth=1")).toBe(false);
});

test("a long command's row opens to the command first, a few lines of it", async () => {
  const app = await start("Big");
  const row = "role:button[/^docker run/]";
  await app.waitFor(row);
  await app.press(row);
  await app.waitFor("label:Command");
  await app.waitFor("label:Command output");
});

test("one subagent is a row like any other, with its time; it opens its panel, never its steps inline", async () => {
  const app = await start("Agents");
  const row = "role:button[Agent Find the login bug]";
  await app.waitFor(row);
  expect(app.accessibility(row)?.expanded).toBeUndefined();
  expect(app.shows(`${row} >> text:/\\d+s$/`)).toBe(true);
  // No group around one agent.
  expect(app.shows("text:1 done")).toBe(false);
  await app.press(row);
  await app.waitFor("text:/^subagent:a1/");
  expect(app.shows("role:button[Read src/login.ts]")).toBe(false);
});

test("several agents sit under one row that counts them; each is the same row inside", async () => {
  const app = await start("Agents");
  await app.waitFor("role:button[3 agents, 1 failed, 2 done]");
  expect(app.accessibility("role:button[3 agents, 1 failed, 2 done]")?.expanded).toBe(true);
  await app.waitFor("role:button[Agent Review the server]");
  // Inside the group a row says its status, not a time: the group's line has it.
  expect(app.shows("role:button[Agent Review the server] >> text:Failed")).toBe(true);
});

test("live, the turn says once that it works: a running step spins, nothing else says Working", async () => {
  const app = await start("Live");
  await app.waitFor("label:Working for 1m 12s");
  expect(app.shows("text:Working…")).toBe(false);
  expect(app.shows("text:Running…")).toBe(false);
});

test("a prompt an agent sent shows its sender, which opens that session; the user's own shows none", async () => {
  const app = await start("Sender");
  const from = "role:button[From Plan the loader move, open it]";
  await app.waitFor(from);
  // The sender is only on what an agent sent: three prompts, one without.
  expect(app.shows("role:button[/^From /] >> nth=1")).toBe(true);
  expect(app.shows("role:button[/^From /] >> nth=2")).toBe(false);
  expect(app.shows("text:Thanks, that is all.")).toBe(true);
  await app.press(from);
  await app.waitFor("text:Opened: Plan the loader move");
});

test("a sender whose session is gone says so and stays a button", async () => {
  const app = await start("Sender");
  await app.waitFor("role:button[From Removed session, open it]");
});
