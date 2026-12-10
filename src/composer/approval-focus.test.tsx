// Where the focus goes once an approval is answered: back to the prompt only for a hardware keyboard (the Input axis),
// never by raising a phone's soft keyboard over the thread.
import { expect, open, test } from "nsh/test";

// On the phone the prompt comes in by a paste, not a hardware keyboard's keys (which would make it a phone with a keyboard
// attached, whose prompt rightly keeps the focus): what is sent puts the soft keyboard away.
const pending = async (platform: "android" | "macos") => {
  const app = await open("../conversation/session.preview.tsx", { platform });
  await (platform === "android" ? app.paste("label:Prompt", { text: "hi" }) : app.type("label:Prompt", "hi"));
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  return app;
};

test("a phone's Allow leaves the prompt unfocused: no soft keyboard comes up over the thread", async () => {
  const app = await pending("android");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.keyboard.press("x");
  expect(app.value("label:Prompt")).toBe("");
});

test("a desktop's Allow gives the focus back to the prompt, so typing goes on", async () => {
  const app = await pending("macos");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.keyboard.press("x");
  expect(app.value("label:Prompt")).toBe("x");
});
