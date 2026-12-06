import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 1000, height: 700 } as const;

test("the draft's workspace picker opens on a press", async () => {
  const app = await open("./shell.preview.tsx", desktop);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Workspace]");
  await app.waitFor("text:Add workspace…");
  expect(app.shows("text:Add workspace…")).toBe(true);
});

test("with a mouse, the workspace menu opens over the focused composer, which keeps editing under it", async () => {
  // No input listeners at its root: the press stays the desktop's mouse, so the anchored menu opens, not the sheet.
  const app = await open("../conversation/conversation.preview.tsx", desktop);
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
