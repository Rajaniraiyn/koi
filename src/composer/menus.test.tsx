import { expect, open, test } from "nsh/test";

// The system's menus on iOS and Android (MenuButton, ContextMenu with items) are the OS's own: a headless run shows
// their triggers but cannot open them, so these check what the app draws around them.

test("on iOS the model and permission pickers are the system's menus, not drawn popups", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "ios" });
  await app.waitFor("label:Prompt");
  expect(app.shows("role:button[Model]")).toBe(true);
  expect(app.shows("label:Permission mode: Default")).toBe(true);
  expect(app.shows("label:Search models")).toBe(false);
});

test("on Android the model picker is a sheet of every agent's models, and choosing one closes it", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android" });
  await app.waitFor("label:Prompt");
  await app.press("role:button[Model]");
  await app.waitFor("label:Models >> text:Claude Code");
  await app.waitFor("label:Models >> text:Codex");
  expect(app.shows("label:Search models")).toBe(true);
  await app.press("label:Models >> text:Sonnet 5.5");
  await app.waitFor("label:Models", { state: "gone" });
  await app.waitFor("text:Sonnet 5.5");
});

test("on the desktops the model picker's trigger names the model and Mod+Shift+M in its tooltip", async () => {
  const app = await open("./composer.preview.tsx", { platform: "macos", width: 760, height: 700 });
  await app.hover("label:Wide >> role:button[Model]");
  await app.waitFor("text:Model: Opus 4.7");
  await app.waitFor("text:⇧⌘M");
});
