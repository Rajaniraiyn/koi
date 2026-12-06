import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1200, height: 760 } as const;

test("one title bar: the side panel's tabs sit in the row of the conversation's header, the docks' toggles at its end", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  // Alone in its group the conversation's tab is the session's header; the row ends with the docks' toggles.
  const header = app.layout("role:tab >> nth=0");
  expect(app.shows("role:toolbar[Panels] >> role:button[Show side panel]")).toBe(true);

  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  const tab = app.layout("role:tab[README.md]");
  // In the right dock, T3 Code's width from the window's right edge, less the islands' inset; in the header's row.
  expect(tab?.x ?? 0).toBeGreaterThan(1200 - 450);
  expect(tab?.y).toBe(header?.y);
  expect(app.layout("role:tabpanel >> nth=0")?.y).toBe(app.layout("role:tabpanel >> nth=1")?.y);
  // The toggles moved to the end of the side panel's bar, the window's top right; no second Hide in the dock.
  expect(app.layout("role:toolbar[Panels]")?.x ?? 0).toBeGreaterThan(tab?.x ?? 0);
  expect(app.count("label:Hide side panel")).toBe(1);

  // Hidden and shown again (the toggle, Mod+Alt+B), the panel as it was.
  await app.press("role:toolbar[Panels] >> role:button[Hide side panel]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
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

test("closing a dock's last tab hides it; shown again it offers the launcher, whose choice takes the tab's place", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  await app.hover("role:tab[README.md]");
  await app.press("label:Close README.md");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  expect(app.shows("role:button[Show side panel]")).toBe(true);

  await app.press("role:button[Show side panel]");
  await app.waitFor("role:tab[New tab]");
  // A terminal goes anywhere: chosen in the side panel, it opens there.
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  expect(app.shows("role:tab[New tab]")).toBe(false);
  expect(app.layout("role:tab[Terminal]")?.x ?? 0).toBeGreaterThan(700);
});

test("Mod+J shows the bottom dock with the launcher; each bar's New tab adds another", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[New tab]");
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  // Under the conversation, from the left.
  expect(app.layout("role:tab[Terminal]")?.x ?? 99).toBeLessThan(20);
  expect(app.layout("role:tab[Terminal]")?.y ?? 0).toBeGreaterThan(400);
  // The bottom bar's New tab (the second: the header's is first).
  await app.press("role:button[New tab] >> nth=1");
  await app.waitFor("role:tab[New tab]");
  await app.press("role:button[Terminal]");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 2);
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[Terminal]", { state: "gone" });
  await app.keyboard.press("mod+j");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 2);
});

test("the palette's panel commands act on the dock shown", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Show changes");
  await app.press("role:option[Show changes]");
  await app.waitFor("role:tab[Changes]");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Toggle side panel");
  await app.press("role:option[Toggle side panel]");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
});

test("the panels are the workspace's: another session keeps them, its own ones close; another workspace has its own", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open terminal]");
  await app.press("role:button[Open file]");
  await app.press("role:button[Open turn]");
  await app.press("role:button[Open plan]");
  await app.waitFor("role:tab[Turn changes]");
  await app.waitFor("role:tab[Plan]");

  // Another session of the workspace: the terminal, the file and the plan stay; the first session's turn closes.
  await app.press("role:button[Second session]");
  await app.waitFor("role:tab[Turn changes]", { state: "gone" });
  expect(app.shows("role:tab[Terminal]")).toBe(true);
  expect(app.shows("role:tab[README.md]")).toBe(true);
  expect(app.shows("role:tab[Plan]")).toBe(true);

  // Another workspace: none of them; back, they are where they were.
  await app.press("role:button[Other workspace]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  expect(app.shows("role:tab[Terminal]")).toBe(false);
  await app.press("role:button[First session]");
  await app.waitFor("role:tab[README.md]");
  expect(app.shows("role:tab[Terminal]")).toBe(true);
});

test("the conversation is a panel: beside another tab of its group it drags into the side panel", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open changes]");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  /** Drags the tab `from` onto the tab `to`. */
  const drag = async (from: string, to: string) => {
    const [start, end] = [app.layout(from), app.layout(to)];
    await app.drag(from, { x: (end?.x ?? 0) + 20 - (start?.x ?? 0), y: (end?.y ?? 0) - (start?.y ?? 0) });
  };
  // The file joins the conversation's group, which then shows a tab for each.
  await drag("role:tab[README.md]", "role:tab >> nth=0");
  await app.waitUntil(() => (app.layout("role:tab[README.md]")?.x ?? 999) < 600);
  await drag("role:tab[New session]", "role:tab[Changes]");
  await app.waitUntil(() => (app.layout("role:tab[New session]")?.x ?? 0) > 600);
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
});

test("the palette moves the conversation into the side panel and back; the center offers the launcher meanwhile", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Move conversation");
  await app.press("role:option[Move conversation to the side panel]");
  await app.waitFor("role:button[Terminal]");
  expect(app.layout("label:Prompt")?.x ?? 0).toBeGreaterThan(600);
  // Moved, it still takes presses.
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Move conversation");
  await app.press("role:option[Move conversation to the center]");
  await app.waitFor("role:button[Terminal]", { state: "gone" });
  expect(app.layout("label:Prompt")?.x ?? 999).toBeLessThan(600);
  // Back, it still takes presses too.
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Allow]", { state: "gone" });
  await app.type("label:Prompt", "back");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: back");
});

test("without a session (the draft) the dock opens terminals, files and changes; a session's panels say they need one", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Draft]");
  await app.waitFor("text:The draft");
  await app.keyboard.press("mod+j");
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  await app.press("role:button[Show side panel]");
  await app.press("role:button[Files]");
  await app.waitFor("role:tab[Files]");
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
  await app.press("role:toolbar[Panels] >> role:button[Show side panel]");
  await app.waitFor("role:tab[README.md]");
  // Its last tab closed, the drawer goes; shown again it offers the launcher.
  await app.press("label:Close README.md");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  await app.press("role:toolbar[Panels] >> role:button[Show side panel]");
  await app.waitFor("role:button[Terminal]");
});

test("on a phone a panel opens in a drawer with a header; its last tab closed, the drawer goes and shows the launcher again", async () => {
  const app = await open("./dock.preview.tsx", { platform: "android" });
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("text:Panels");
  expect(app.shows("role:tab[README.md]")).toBe(true);
  await app.press("label:Close README.md");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  await app.waitFor("text:Panels", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:button[Terminal]");
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
});

test("with a panel open the conversation still takes presses", async () => {
  const app = await open("./dock.preview.tsx", desktop);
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

test("the conversation moved into a dock of its own still takes presses once another panel opens beside it", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Move conversation");
  await app.press("role:option[Move conversation to the side panel]");
  await app.waitFor("role:button[Terminal]");
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  await app.press("role:tab[New session]");
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
});
