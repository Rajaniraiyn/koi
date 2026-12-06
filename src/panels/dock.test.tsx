import { expect, open, test } from "nsh/test";

test("the conversation alone has no tab bar; a panel opens in the right dock, which hides and shows again", async () => {
  const app = await open("./dock.preview.tsx", { platform: "macos", width: 1200, height: 760 });
  await app.waitFor("text:What should we work on?");
  expect(app.shows("role:button[Hide panel]")).toBe(false);

  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  const tab = app.layout("role:tab[README.md]");
  // In the right dock, T3 Code's width from the window's right edge.
  expect(tab?.x).toBe(1200 - 440);
  // Alone in its group the conversation's tab draws nothing, and its bar takes no room: it starts where the dock's tabs do.
  expect(app.layout("role:tabpanel >> nth=0")?.y).toBe(tab?.y);
  expect(app.shows("label:Hide panel")).toBe(true);

  // The group's toolbar hides the dock; the header's toggle (or Mod+Alt+B) shows it again, the panel as it was.
  await app.press("role:toolbar[Panels] >> role:button[Hide panel]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  expect(app.shows("role:toolbar[Panels] >> role:button[Show panel]")).toBe(true);
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[README.md]");
  await app.press("role:toolbar[Panels] >> role:button[Hide panel]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  await app.press("role:toolbar[Panels] >> role:button[Show panel]");
  await app.waitFor("role:tab[README.md]");

  // Opening it again shows the one there; another panel joins its group as a tab.
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  expect(app.layout("role:tab[Changes]")?.y).toBe(tab?.y);
  await app.press("role:button[Open file]");
  expect(app.count("role:tab[README.md]")).toBe(1);

  // Under the pointer a tab's icon turns into its close button.
  await app.hover("role:tab[Changes]");
  await app.press("label:Close Changes");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  expect(app.shows("role:tab[README.md]")).toBe(true);
});

test("Mod+J opens a terminal in the bottom dock, and hides and shows it", async () => {
  const app = await open("./dock.preview.tsx", { platform: "macos", width: 1200, height: 760 });
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[Terminal]");
  // Under the conversation, from the left.
  expect(app.layout("role:tab[Terminal]")?.x).toBe(0);
  expect(app.layout("role:tab[Terminal]")?.y ?? 0).toBeGreaterThan(400);
  // Its toolbar adds another.
  await app.press("role:button[New terminal]");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 2);
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[Terminal]", { state: "gone" });
  await app.keyboard.press("mod+j");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 2);
});

test("the palette's panel commands act on the session shown", async () => {
  const app = await open("./dock.preview.tsx", { platform: "macos", width: 1200, height: 760 });
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Show changes");
  await app.press("role:option[Show changes]");
  await app.waitFor("role:tab[Changes]");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Toggle panel");
  await app.press("role:option[Toggle panel]");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
});

test("a narrow pane presents the right dock as a drawer over the conversation", async () => {
  const app = await open("./dock.preview.tsx", { platform: "macos", width: 560, height: 700 });
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  expect(app.shows("role:button[Maximize]")).toBe(false);
  await app.press("label:Close");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  // The panel stays: the header's toggle presents it again.
  await app.press("role:toolbar[Panels] >> role:button[Show panel]");
  await app.waitFor("role:tab[README.md]");
});

test("on a phone a panel opens in a drawer with a header, and the page's Panels button brings it back", async () => {
  const app = await open("./dock.preview.tsx", { platform: "android" });
  await app.waitFor("text:Ask anything");
  await app.press("role:button[Open file]");
  await app.waitFor("text:Panels");
  expect(app.shows("role:tab[README.md]")).toBe(true);
  await app.press("label:Close");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
});

test("with a panel open the conversation still takes presses", async () => {
  const app = await open("./dock.preview.tsx", { platform: "macos", width: 1200, height: 760 });
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
  await app.waitFor("text:Needs approval");
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Allow]", { state: "gone" });
});
