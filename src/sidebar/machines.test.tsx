import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 1000, height: 700 } as const;

test("the sidebar and Settings give each machine one status line from the same table, and an action only where one helps", async () => {
  const app = await open("./machines.preview.tsx", desktop);
  await app.waitFor("text:Offline · Reconnect");
  // The sidebar's lines say the status and its action; a connected machine and one still being reached have none to press.
  expect(app.shows("role:button[Reconnect (desk)]")).toBe(true);
  expect(app.shows("text:Not paired · Pair again")).toBe(true);
  expect(app.shows("text:Connecting…")).toBe(true);
  expect(app.shows("text:Sign in")).toBe(true);
  expect(app.shows("role:button[Pair again (old)]")).toBe(true);
  expect(app.shows("role:button[Sign in (box)]")).toBe(true);
  // Settings' rows say the status, where the machine is, and put the action in a button.
  expect(app.shows("text:Offline · desk:7650")).toBe(true);
  expect(app.shows("text:Not paired · old:7650")).toBe(true);
  expect(app.shows("text:Connecting… · new:7650")).toBe(true);
  expect(app.shows("text:Needs sign-in · box")).toBe(true);
  expect(app.shows("text:Connected")).toBe(true);
  // This machine is never forgotten; the others can be.
  expect(app.shows("role:button[Forget here]")).toBe(false);
  expect(app.shows("role:button[Forget desk]")).toBe(true);
  expect(app.shows("role:button[Forget box]")).toBe(true);
});
