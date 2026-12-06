import { expect, open, test } from "nsh/test";

// The echo agent asks to run `ls`, then says how the call was answered: "ran" allowed, a failed call denied.
const pending = async () => {
  const app = await open("./session.preview.tsx", { platform: "macos" });
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  return app;
};

test("Mod+Return allows a pending approval, even from the composer", async () => {
  const app = await pending();
  await app.keyboard.press("mod+enter");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.waitFor("role:button[Stop]", { state: "gone" });
  expect(app.shows("text:Failed")).toBe(false);
  expect(app.shows("text:Denied")).toBe(false);
});

test("Escape denies a pending approval", async () => {
  const app = await pending();
  await app.keyboard.press("escape");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.waitFor("role:button[Stop]", { state: "gone" });
  // The denied call folds into the turn's summary (which names denials only where there's room); opened, it says so.
  await app.press("role:button[/^Worked/]");
  await app.waitFor("text:/Denied|Failed/");
});

test("Escape in an open popover (the model picker) closes the popover, and the approval still waits", async () => {
  const app = await pending();
  await app.press("role:button[Model]");
  await app.waitFor("text:Sonnet 5.5");
  await app.keyboard.press("escape");
  await app.waitFor("text:Sonnet 5.5", { state: "gone" });
  expect(app.shows("role:button[Allow]")).toBe(true);
});

// The popover gives the focus back to the composer, whose text area would keep Escape: the composer denies.
test("once the popover closed, Escape denies again", async () => {
  const app = await pending();
  await app.press("role:button[Model]");
  await app.keyboard.press("escape");
  await app.waitFor("text:Sonnet 5.5", { state: "gone" });
  await app.keyboard.press("escape");
  await app.waitFor("role:button[Allow]", { state: "gone" });
});
