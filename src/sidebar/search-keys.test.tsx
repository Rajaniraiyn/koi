import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1000, height: 700 } as const;

test("Escape in the sidebar's search clears it first, then leaves and closes it", async () => {
  const app = await open("./sidebar.preview.tsx", desktop);
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.press("role:button[Search]");
  await app.waitFor("label:Search sessions");
  await app.type("label:Search sessions", "nothing like it");
  await app.waitFor("text:/No sessions match/");
  await app.keyboard.press("escape");
  expect(app.value("label:Search sessions")).toBe("");
  await app.waitFor("text:/No sessions match/", { state: "gone" });
  // Empty, Escape leaves the field for the composer: what is typed next goes there.
  await app.keyboard.press("escape");
  await app.waitFor("label:Search sessions", { state: "gone" });
  await app.waitFor("role:button[Search]");
  await app.keyboard.press("x");
  expect(app.value("label:Prompt")).toBe("x");
});
