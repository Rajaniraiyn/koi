import { expect, open, test } from "nsh/test";

test("earlier conversation pages prepend on demand", async () => {
  const app = await open("./history.preview.tsx", { platform: "macos", height: 800 });
  await app.waitFor("text:Recent prompt");
  expect(app.shows("text:Earlier prompt")).toBe(false);
  await app.press("role:button[Load earlier messages]");
  await app.waitFor("text:Earlier prompt");
  expect(app.shows("text:Recent prompt")).toBe(true);
  expect(app.shows("role:button[Load earlier messages]")).toBe(false);
  await app.press("role:button[Advance recent window]");
  await app.waitFor("text:Newest prompt");
  expect(app.shows("text:Recent prompt")).toBe(true);
});

test("prompt recall can cross the history boundary without adding older conversation rows", async () => {
  const app = await open("./history.preview.tsx", { platform: "macos", height: 800 });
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
  expect(app.shows("role:button[Load earlier messages]")).toBe(true);
});

test("a rejected old page cannot block or replace a read after the recent window moves", async () => {
  const app = await open("./history.preview.tsx", { platform: "macos", height: 800 });
  await app.waitFor("text:Recent prompt");
  await app.press("role:button[Hold history reads]");
  await app.press("role:button[Load earlier messages]");
  await app.waitFor("text:History reads 1, prompt reads 0");
  await app.press("role:button[Replace recent window]");
  await app.waitFor("text:Newest prompt");
  await app.press("role:button[Load earlier messages]");
  await app.waitFor("text:History reads 2, prompt reads 0");
  await app.press("role:button[Reject stale reads]");
  expect(app.shows("text:Loading earlier messages…")).toBe(true);
  expect(app.shows("text:Obsolete history failed")).toBe(false);
  await app.press("role:button[Resolve current reads]");
  await app.waitFor("text:Earlier prompt");
});

test("prompt recall after a window replacement reads the current index while an old read settles", async () => {
  const app = await open("./history.preview.tsx", { platform: "macos", height: 800 });
  async function recallBeyondWindow(prompts: number) {
    await app.type("label:Prompt", "draft");
    await app.clear("label:Prompt");
    for (let step = 0; step <= prompts; step++) await app.keyboard.press("up");
  }
  await app.waitFor("text:Recent prompt");
  await app.press("role:button[Hold history reads]");
  await recallBeyondWindow(2);
  await app.waitFor("text:History reads 0, prompt reads 1");
  await app.press("role:button[Replace recent window]");
  await app.waitFor("text:Newest prompt");
  await recallBeyondWindow(1);
  await app.waitFor("text:History reads 0, prompt reads 2");
  await app.press("role:button[Reject stale reads]");
  await recallBeyondWindow(1);
  expect(app.shows("text:History reads 0, prompt reads 2")).toBe(true);
  await app.press("role:button[Resolve current reads]");
  // Fixture buttons blur the composer, so return to the same prompt after the read settles.
  await recallBeyondWindow(1);
  await app.waitUntil(() => app.value("label:Prompt") === "Recovered from the prompt index");
});

test("usage is read when details open and shows the model breakdown", async () => {
  const app = await open("./history.preview.tsx", { platform: "macos", height: 800 });
  await app.waitFor("text:Recent prompt");
  expect(app.shows("text:Usage requests 0")).toBe(true);
  await app.press("role:button[Open usage]");
  await app.waitFor("text:Read from cache");
  expect(app.shows("text:echo")).toBe(true);
  expect(app.shows("text:12,400")).toBe(true);
  await app.press("role:button[Done]");
  await app.waitFor("text:Usage requests 1");
});
