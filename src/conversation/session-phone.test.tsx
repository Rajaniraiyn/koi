import { expect, open, test } from "nsh/test";

// A phone mirroring a desktop's session over a network with delay (`session-phone.preview.tsx`).
const failure = "text:The agent stopped: echo failed on purpose";

test("on a mirror a failed turn says why and offers Retry, as its host does", async () => {
  const app = await open("./session-phone.preview.tsx", { platform: "android" });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.type("label:Prompt", "/fail");
  await app.press("role:button[Send]");
  await app.waitFor(failure);
  await app.waitFor("role:button[Retry]");
  await app.press("role:button[Retry]");
  // It fails again at once: one failure, still with Retry.
  await app.wait(300);
  await app.waitFor("role:button[Retry]");
  expect(app.texts().filter((text) => text === "The agent stopped: echo failed on purpose").length).toBe(1);
});

test("sending from far up a long conversation follows to the new turn when it comes, clear of the composer", async () => {
  // On a manual clock the mirror's turn comes only as the test moves time, after the scroll that sending starts.
  const app = await open("./session-phone.preview.tsx", { platform: "android", clock: {} });
  await app.waitFor("id:conversation", { timeout: 10_000 });
  await app.wait(300);
  await app.scroll("id:conversation", -6000);
  await app.waitFor("role:button[Scroll to end]");
  await app.type("label:Prompt", "/fail");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Retry]");
  await app.wait(500);
  const failed = app.layout(failure);
  const retry = app.layout("role:button[Retry]");
  const composer = app.layout("label:Prompt");
  if (!failed || !retry || !composer) throw new Error("no layout");
  expect(failed.clipped).toBe(false);
  // The whole turn, to its Retry, sits above the composer floating over the list.
  expect(retry.y + retry.height).toBeLessThanOrEqual(composer.y);
  expect(app.shows("role:button[Scroll to end]")).toBe(false);
});
