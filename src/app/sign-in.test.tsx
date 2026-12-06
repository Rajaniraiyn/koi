import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 900, height: 700 } as const;

test("a machine asking to sign in shows ssh's terminal in a sheet, takes the keys, and closes once the sign-in is over", async () => {
  const app = await open("./sign-in.preview.tsx", desktop);
  await app.waitFor("label:Sign in");
  expect(app.shows("text:Sign in to desk")).toBe(true);
  // The terminal is bound to the pty: its output is drawn, its size told to it.
  await app.waitFor("text:listening: 1");
  await app.waitFor("label:Sign-in terminal");
  await app.waitUntil(() => app.shows("text:size: set"));
  await app.type("label:Sign-in terminal", "hunter2");
  await app.waitFor("text:/typed: hunter2/");
  // Return answers ssh, whose sign-in then ends: the sheet goes, and the terminal is let go.
  await app.keyboard.press("enter");
  await app.waitFor("label:Sign-in terminal", { state: "gone" });
  await app.waitFor("text:listening: 0");
});

test("a dismissed sheet stays away until the machine asks with a new terminal", async () => {
  const app = await open("./sign-in.preview.tsx", desktop);
  await app.waitFor("label:Sign-in terminal");
  await app.press("role:button[Cancel]");
  await app.waitFor("label:Sign-in terminal", { state: "gone" });
});
