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

test("for a finger in a compact room it is a sheet whose header holds Add and the hidden-folders toggle, at its first detent too", async () => {
  const app = await open("./folder-picker.preview.tsx", { platform: "android" });
  await app.waitFor("label:Add a workspace >> text:projects");
  expect(app.shows("label:Add a workspace sheet height")).toBe(true);
  // Both sit beside the title, above the tree, so the sheet's medium height shows them.
  const title = app.layout("role:header[Add a workspace on studio]");
  const add = app.layout("role:button[Add me]");
  const tree = app.layout("label:Folders");
  expect(Boolean(title && add && tree && Math.abs(add.y + add.height / 2 - (title.y + title.height / 2)) < 2 && add.y < tree.y)).toBe(true);
  expect(app.shows("role:button[Cancel]")).toBe(false);
  await app.press("label:Hidden folders");
  expect(app.accessibility("label:Hidden folders")?.pressed).toBe("true");
  await app.press("role:button[Add me]");
  await app.waitFor("text:Chosen: /home/me");
});

// Input: the path takes the focus as the picker opens only while a hardware keyboard types, so a phone's soft keyboard
// does not rise over the folders (and a phone with a keyboard, or a desktop, types at once).
test("the path is focused on opening where a hardware keyboard types, not on a phone with only its soft keyboard", async () => {
  // A key goes to the focused input, if there is one.
  const mac = await open("./folder-picker.preview.tsx", desktop);
  await mac.waitFor("text:projects");
  const was = mac.value("label:Path");
  await mac.keyboard.press("x");
  expect(mac.value("label:Path")).toBe(`${was}x`);
  const phone = await open("./folder-picker.preview.tsx", { platform: "android" });
  await phone.waitFor("label:Add a workspace >> text:projects");
  const before = phone.value("label:Path");
  await phone.keyboard.press("x");
  expect(phone.value("label:Path")).toBe(before);
});
