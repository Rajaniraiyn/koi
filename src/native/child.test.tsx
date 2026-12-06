import { expect, open, test } from "nsh/test";

test("off the desktops no program starts", async () => {
  const { spawnChild } = await import("./child");
  await expect(spawnChild("sh", [], "/")).rejects.toMatchObject({ code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
});

test("on a desktop a program's lines stream apart by stream, it reads what is written, and its exit arrives last (without the user's agent)", async () => {
  const app = await open("./child.preview.tsx", { platform: "linux", width: 600, height: 400 });
  await app.waitFor("text:Can spawn true");
  await app.waitFor("text:exited 3", { timeout: 20_000 });
  // SSH_AUTH_SOCK is the user's session: only `ssh` gets it, not `sh`.
  expect(app.shows("text:Out: one | got hello auth=none")).toBe(true);
  expect(app.shows("text:Err: oops")).toBe(true);
});
