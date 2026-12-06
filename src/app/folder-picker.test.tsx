import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1000, height: 700 } as const;

test("Tab in the path completes a folder's name when there is one to complete", async () => {
  const app = await open("./folder-picker.preview.tsx", desktop);
  await app.waitFor("text:projects");
  await app.clear("label:Path");
  await app.type("label:Path", "/home/me/pro");
  await app.keyboard.press("tab");
  expect(app.value("label:Path")).toBe("/home/me/projects/");
});

test("Tab with nothing to complete leaves the path for the folders, as Tab does anywhere", async () => {
  const app = await open("./folder-picker.preview.tsx", desktop);
  await app.waitFor("text:projects");
  await app.clear("label:Path");
  await app.type("label:Path", "/home/me/zzz");
  await app.keyboard.press("tab");
  // The path kept what was typed; the focus is on the folders now, whose Down moves the selection (and the path with it).
  expect(app.value("label:Path")).toBe("/home/me/zzz");
  await app.keyboard.press("down");
  expect(app.value("label:Path")).not.toBe("/home/me/zzz");
});
