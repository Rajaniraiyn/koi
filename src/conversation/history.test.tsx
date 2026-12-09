import { expect, open, test } from "nsh/test";

const options = (history = "") => ({ platform: "macos" as const, height: 800, storage: { history } });

test("a window shorter than a page reads the page before it by itself, with no button", async () => {
  const app = await open("./history.preview.tsx", options());
  await app.waitFor("text:Earlier prompt");
  expect(app.shows("text:Recent prompt")).toBe(true);
  expect(app.shows("role:button[Retry loading earlier messages]")).toBe(false);
  await app.press("role:button[Advance recent window]");
  await app.waitFor("text:Newest prompt");
  expect(app.shows("text:Recent prompt")).toBe(true);
});

test("a read that fails shows its reason and a Retry, and Retry reads again", async () => {
  const app = await open("./history.preview.tsx", options("fail"));
  await app.waitFor("role:button[Retry loading earlier messages]");
  expect(app.shows("text:The host did not answer")).toBe(true);
  expect(app.shows("text:Earlier prompt")).toBe(false);
  await app.press("role:button[Allow history reads]");
  await app.press("role:button[Retry loading earlier messages]");
  await app.waitFor("text:Earlier prompt");
  expect(app.shows("role:button[Retry loading earlier messages]")).toBe(false);
});

test("prompt recall can cross the window's boundary into the index without adding older conversation rows", async () => {
  const app = await open("./history.preview.tsx", options("never"));
  await app.waitFor("text:Recent prompt");
  await app.type("label:Prompt", "draft");
  await app.clear("label:Prompt");
  await app.keyboard.press("up");
  expect(app.value("label:Prompt")).toBe("Middle prompt");
  await app.keyboard.press("up");
  expect(app.value("label:Prompt")).toBe("Recent prompt");
  await app.keyboard.press("up");
  await app.waitUntil(() => app.value("label:Prompt") === "Recovered from the prompt index");
  expect(app.shows("text:Earlier prompt")).toBe(false);
});

test("usage is read when details open and shows the model breakdown", async () => {
  const app = await open("./history.preview.tsx", options());
  await app.waitFor("text:Recent prompt");
  expect(app.shows("text:Usage requests 0")).toBe(true);
  await app.press("role:button[Open usage]");
  await app.waitFor("text:Cache reads");
  expect(app.shows("text:All on echo")).toBe(true);
  expect(app.shows("text:12.4k")).toBe(true);
  await app.press("role:button[Done]");
  await app.waitFor("text:Usage requests 1");
});
