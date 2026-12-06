import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 1200, height: 800 } as const;

test("a session's state changing keeps its conversation: the model picker open in it stays open", async () => {
  const app = await open("./shell.preview.tsx", desktop);
  await app.press("label:Show session");
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  await app.press("role:button[Model]");
  await app.waitFor("text:Sonnet 5.5");
  // Allowing ends the turn: the session's state changes, which must not build the conversation (and its picker) again.
  await app.keyboard.press("mod+enter");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.wait(100);
  expect(app.shows("text:Sonnet 5.5")).toBe(true);
});
