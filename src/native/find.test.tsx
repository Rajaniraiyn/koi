import { expect, open, test } from "nsh/test";

test("off the desktops no workspace is searched", async () => {
  const { canFind, createFinder } = await import("./find");
  expect(canFind).toBe(false);
  await expect(createFinder().find("/", "app")).rejects.toMatchObject({ code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
});

test("on a desktop a workspace's files are found as git sees them (ignored, hidden left out), with where they matched, until closed", async () => {
  const app = await open("./find.preview.tsx", { platform: "linux", width: 600, height: 400 });
  await app.waitFor("text:Can find true");
  // dist/, which .ignore names, and the hidden folder stay out; "app" matched at 4..6.
  await app.waitFor("text:Found: src/app.ts [4,5,6]", { timeout: 20_000 });
  // Closed and searched again: a new index, the same answer.
  await app.waitFor("text:Reopened: src/app.ts", { timeout: 20_000 });
});
