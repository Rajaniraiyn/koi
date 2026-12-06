import { expect, open, test } from "nsh/test";

test("a finished turn says what it used in one quiet line", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  // The echo agent's made-up usage: 11,200 in and 1,200 out, for 8 cents; then its model and how long the turn took.
  await app.waitFor("text:/^12\\.4k tokens · \\$0\\.08 · echo · \\d+s$/");
});

test("a failed turn says why, and Retry runs it again for the same prompt, never a second copy of it", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.type("label:Prompt", "/fail");
  await app.press("role:button[Send]");
  await app.waitFor("text:The agent stopped: echo failed on purpose");
  const prompts = () => app.texts().filter((text) => text === "/fail").length;
  const before = prompts();
  await app.press("role:button[Retry]");
  // The echo agent fails again at once: the conversation still shows its prompt, and the failure, once.
  await new Promise((resolve) => setTimeout(resolve, 200));
  await app.waitFor("role:button[Retry]");
  expect(prompts()).toBe(before);
  expect(app.texts().filter((text) => text === "The agent stopped: echo failed on purpose").length).toBe(1);
});

test("while the machine reconnects a send waits, and goes once it is back; the draft clears only then", async () => {
  const app = await open("./session-offline.preview.tsx", { platform: "macos" });
  await app.waitFor("label:Prompt");
  await app.press("label:Drop the connection");
  await app.waitFor("text:Reconnecting to desk…");
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  expect(app.value("label:Prompt")).toBe("hi");
  expect(app.shows("text:echo: hi")).toBe(false);
  await app.press("label:Bring it back");
  await app.waitFor("text:echo: hi");
  expect(app.value("label:Prompt")).toBe("");
  expect(app.shows("text:Reconnecting to desk…")).toBe(false);
});

test("once the tries run out a waiting send fails and keeps its text; offline, Send is off until Reconnect", async () => {
  const app = await open("./session-offline.preview.tsx", { platform: "macos" });
  await app.waitFor("label:Prompt");
  await app.press("label:Drop the connection");
  await app.type("label:Prompt", "keep me");
  await app.press("role:button[Send]");
  await app.press("label:Give up");
  await app.waitFor("text:desk is offline");
  expect(app.value("label:Prompt")).toBe("keep me");
  expect(app.enabled("role:button[Send]")).toBe(false);
  await app.press("role:button[Reconnect]");
  await app.waitFor("text:desk is offline", { state: "gone" });
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: keep me");
  expect(app.value("label:Prompt")).toBe("");
});

test("an agent that cannot run says why where the prompt is written, and in the model picker instead of an empty list", async () => {
  const app = await open("./session-health.preview.tsx", { platform: "macos" });
  await app.waitFor("text:Sign in to Claude Code in a terminal");
  await app.waitFor("role:button[Check again]");
  await app.press("role:button[Model]");
  await app.press("role:button[Codex]");
  await app.waitFor("text:Codex isn't installed on studio");
  expect(app.shows("text:No models match")).toBe(false);
  expect(app.shows("role:button[Open Settings]")).toBe(true);
});
