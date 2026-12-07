import { expect, open, test } from "nsh/test";
import { desktop, phone } from "../forms";

test("the draft's workspace picker opens on a press", async () => {
  const app = await open("./shell.preview.tsx", desktop.linux);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Workspace]");
  await app.waitFor("text:Add workspace…");
  expect(app.shows("text:Add workspace…")).toBe(true);
});

test("with a mouse, the workspace menu opens over the focused composer, which keeps editing under it", async () => {
  // No input listeners at its root: the press stays the desktop's mouse, so the anchored menu opens, not the sheet.
  const app = await open("../conversation/conversation.preview.tsx", desktop.linux);
  await app.waitFor("label:Prompt");
  await app.keyboard.press("a");
  await app.press("role:button[Workspace]");
  await app.waitFor("role:menuitem[Add workspace…]");
  expect(app.accessibility("role:button[Workspace]")?.expanded).toBe(true);
  // The press did not end the composer's editing (GTK's blur as the button goes down).
  await app.keyboard.press("b");
  expect(app.value("label:Prompt")).toBe("ab");
  await app.keyboard.press("escape");
  await app.waitFor("role:menuitem[Add workspace…]", { state: "gone" });
  await app.keyboard.press("c");
  expect(app.value("label:Prompt")).toBe("abc");
});

test("on a phone a tap on the page outside the composer puts the keyboard away and the empty composer back into its pill", async () => {
  const app = await open("./shell.preview.tsx", phone.android);
  await app.waitFor("label:Prompt");
  expect(app.shows("role:button[Model]")).toBe(false);
  await app.press("label:Prompt");
  await app.waitFor("role:button[Model]");
  // A while later (a press on the composer keeps it in use for `pressReach`), a tap on the page where nothing takes it
  // (the hero's text), as on a messenger's empty thread.
  await app.wait(700);
  await app.press("text:What should we work on?");
  await app.waitFor("role:button[Model]", { state: "gone" });
  // A control on the page still works on the first tap while the keyboard is up.
  await app.press("label:Prompt");
  await app.waitFor("role:button[Model]");
  await app.press("role:button[Workspace]");
  await app.waitFor("text:Add workspace…");
});
