// A user message taller than ten lines shows folded under "Show more", opens on press and folds back; a short one has no control.
import { expect, open, test } from "nsh/test";

const long = Array.from({ length: 240 }, (_, at) => `word${at}`).join(" ");

test("a long prompt folds, opens in place and folds back, and a short one has no control", async () => {
  const app = await open("./session.preview.tsx", { platform: "macos", width: 420, height: 800 });
  await app.waitFor("text:What should we work on?");
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
  expect(app.shows("label:Show more of this message")).toBe(false);
  await app.waitFor("text:Needs approval");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.type("label:Prompt", long);
  await app.press("role:button[Send]");
  await app.waitFor("label:Show more of this message");
  expect(app.shows("label:Show less of this message")).toBe(false);
  await app.press("label:Show more of this message");
  await app.waitFor("label:Show less of this message");
  expect(app.shows("label:Show more of this message")).toBe(false);
  await app.press("label:Show less of this message");
  await app.waitFor("label:Show more of this message");
});
