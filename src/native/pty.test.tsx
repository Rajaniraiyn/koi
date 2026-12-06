import { expect, open, test } from "nsh/test";

test("off the desktops no shell starts", async () => {
  const { canSpawn, spawnShell } = await import("./pty");
  expect(canSpawn).toBe(false);
  await expect(spawnShell("/", 80, 24)).rejects.toMatchObject({ code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
});

test("off the desktops no program starts in a terminal", async () => {
  const { spawnPty } = await import("./pty");
  await expect(spawnPty("sh", [], "/", 80, 24)).rejects.toMatchObject({ code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
});

test("on a desktop the user's shell runs in a terminal of the size asked, and its exit status arrives last", async () => {
  const app = await open("./pty.preview.tsx", { platform: "linux", width: 600, height: 400 });
  await app.waitFor("text:Can spawn true");
  await app.waitFor("text:exited 7", { timeout: 20_000 });
  expect(app.shows("text:Printed the sum")).toBe(true);
  // Any granted program runs in a terminal of the size asked.
  await app.waitFor("text:program 4 sized", { timeout: 20_000 });
});
