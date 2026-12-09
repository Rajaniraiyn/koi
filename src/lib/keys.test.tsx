import { expect, open, test } from "nsh/test";

test("a keymap table rebinds and unbinds Koi's actions, and the keys shown follow it", async () => {
  const app = await open("./keys.preview.tsx", { platform: "macos", width: 400, height: 300 });
  await app.waitFor("text:Palette key mod+k ⌘K");
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Palette ran 1");
  await app.press("role:button[Rebind]");
  await app.waitFor("text:Palette key mod+p ⌘P");
  await app.keyboard.press("mod+k");
  await app.keyboard.press("mod+p");
  await app.waitFor("text:Palette ran 2");
  expect(app.shows("text:Palette ran 3")).toBe(false);
});

test("a table NSH refuses changes nothing", async () => {
  const app = await open("./keys.preview.tsx", { platform: "linux", width: 400, height: 300 });
  await app.waitFor("text:Palette key mod+k Ctrl+K");
  await app.press("role:button[Break]");
  await app.waitFor("text:/Table refused: .*kk/");
  expect(app.shows("text:Palette key mod+k Ctrl+K")).toBe(true);
  await app.keyboard.press("mod+p");
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Palette ran 1");
  expect(app.shows("text:Palette ran 2")).toBe(false);
});
