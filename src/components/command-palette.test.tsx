import { expect, open, test } from "nsh/test";
import { until } from "../sync/testing";

const desktop = { platform: "macos", width: 1100, height: 720 } as const;
const palette = "label:Command palette";

async function withWorkspace() {
  const app = await open("../../app.tsx", desktop);
  await app.press("role:button[Add workspace] >> nth=0");
  await app.clear("label:Path");
  await app.type("label:Path", "/tmp");
  await app.submit("label:Path");
  await app.waitFor("text:tmp");
  return app;
}

test("Mod+K toggles the palette, which lists workspaces and commands with their shortcuts", async () => {
  const app = await withWorkspace();
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:New session in tmp`);
  expect(app.shows(`${palette} >> text:Toggle sidebar`)).toBe(true);
  expect(app.shows(`${palette} >> text:⌘B`)).toBe(true);
  expect(app.shows(`${palette} >> text:Workspaces`)).toBe(true);
  await app.keyboard.press("mod+k");
  await until(() => !app.shows(palette));
});

test("the query filters the rows, and Return runs the first match", async () => {
  const app = await open("../../app.tsx", desktop);
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "toggle side");
  await app.waitFor(`${palette} >> text:Toggle sidebar`);
  expect(app.shows(`${palette} >> text:Next session`)).toBe(false);
  await app.keyboard.press("enter");
  await until(() => !app.shows(palette));
  await app.waitFor("label:Show sidebar");
});

test("Mod+Shift+P opens on the commands alone, and a query that matches nothing says so", async () => {
  const app = await withWorkspace();
  await app.keyboard.press("mod+shift+p");
  await app.waitFor(`${palette} >> text:New session without a workspace`);
  expect(app.shows(`${palette} >> text:New session in tmp`)).toBe(false);
  await app.type("label:Search commands", "zzqx");
  await app.waitFor(`${palette} >> text:No matches`);
  await app.keyboard.press("escape"); // clears the query
  await app.keyboard.press("escape"); // closes
  await until(() => !app.shows(palette));
});

test("sessions are listed, most recent first, with the current session's commands", async () => {
  const app = await withWorkspace();
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "new session in tmp");
  await app.keyboard.press("enter");
  await app.waitFor("label:Model");
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:Sessions`);
  expect(app.shows(`${palette} >> text:now`)).toBe(true);
  expect(app.shows(`${palette} >> text:Current session`)).toBe(true);
  expect(app.shows(`${palette} >> text:Copy workspace path`)).toBe(true);
  expect(app.shows(`${palette} >> text:Delete session…`)).toBe(true);
  // Permission modes are a list of their own; Escape goes back from it.
  await app.type("label:Search commands", "permission mode");
  await app.keyboard.press("enter");
  await app.waitFor(`${palette} >> text:Accept edits`);
  await app.keyboard.press("escape");
  await app.waitFor(`${palette} >> text:Current session`);
  await app.type("label:Search commands", "permission mode");
  await app.keyboard.press("enter");
  await app.press(`${palette} >> text:Accept edits`);
  await until(() => !app.shows(palette));
  await app.waitFor("text:Accept edits");
  // A command used is listed first next time.
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "next session");
  await app.keyboard.press("enter");
  await app.keyboard.press("mod+k");
  await app.waitFor(`${palette} >> text:Recently used`);
});
