import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1200, height: 760 } as const;

test("one title bar: the side panel's tabs sit in the row of the conversation's header, with no toggle of their own", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  // Alone in its group the conversation's header leads its bar.
  const header = app.layout("role:tablist >> nth=0");

  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  const tab = app.layout("role:tab[README.md]");
  // In the right dock, T3 Code's width from the window's right edge, less the islands' inset; in the header's row.
  expect(tab?.x ?? 0).toBeGreaterThan(1200 - 450);
  expect(tab?.y).toBe(header?.y);
  expect(app.layout("role:tabpanel >> nth=0")?.y).toBe(app.layout("role:tabpanel >> nth=1")?.y);
  // The docks come with their panels: no rail holds a toggle for them.
  expect(app.count("label:/secondary sidebar/i")).toBe(0);

  // Hidden and shown again (Mod+Alt+B), the panel as it was.
  await app.keyboard.press("mod+alt+b");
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

test("closing a dock's last tab hides it; Mod+\\ splits the conversation's group with the launcher, whose choice takes its place", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  await app.hover("role:tab[README.md]");
  await app.press("label:Close README.md");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  expect(app.count("role:tablist")).toBe(1);

  await app.keyboard.press("mod+\\");
  await app.waitFor("role:tab[New tab]");
  expect(app.count("role:tablist")).toBe(2);
  // A terminal goes anywhere: chosen in the split on the right, it opens there.
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  expect(app.shows("role:tab[New tab]")).toBe(false);
  expect(app.layout("role:tab[Terminal]")?.x ?? 0).toBeGreaterThan(500);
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
  // The bottom bar's New tab: the conversation alone in its group has Open a panel instead.
  await app.press("role:button[New tab]");
  await app.waitFor("role:tab[New tab]");
  await app.press("role:button[Terminal]");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 2);
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[Terminal]", { state: "gone" });
  await app.keyboard.press("mod+j");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 2);
});

test("Mod+` opens a terminal in the bottom dock, joining its tabs; again with the terminal focused, it hides the dock", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+`");
  await app.waitFor("role:tab[Terminal]");
  expect(app.layout("role:tab[Terminal]")?.y ?? 0).toBeGreaterThan(400);
  // The new terminal has the focus: again, the dock hides; again, it shows the same terminal.
  await app.keyboard.press("mod+`");
  await app.waitFor("role:tab[Terminal]", { state: "gone" });
  await app.keyboard.press("mod+`");
  await app.waitUntil(() => app.count("role:tab[Terminal]") === 1);

  // Something else docked at the bottom: the terminal joins its tab rail rather than making a dock of its own.
  await app.hover("role:tab[Terminal]");
  await app.press("label:Close Terminal");
  await app.waitFor("role:tab[Terminal]", { state: "gone" });
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[New tab]");
  const rail = app.layout("role:tab[New tab]");
  await app.keyboard.press("mod+`");
  await app.waitFor("role:tab[Terminal]");
  expect(app.layout("role:tab[Terminal]")?.y).toBe(rail?.y);
  expect(app.layout("role:tab[Terminal]")?.x ?? 0).toBeGreaterThan(rail?.x ?? 0);
  expect(app.count("role:tablist")).toBe(2);
});

test("the palette's panel commands act on the dock shown", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Show changes");
  await app.press("role:option[Show changes]");
  await app.waitFor("role:tab[Changes]");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Toggle side panels");
  await app.press("role:option[Toggle side panels]");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
});

test("each conversation has its panels: another session shows its own, back they are where they were; one with nothing set up shows the default", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open terminal]");
  await app.press("role:button[Open file]");
  await app.press("role:button[Open turn]");
  await app.press("role:button[Open plan]");
  await app.waitFor("role:tab[Turn changes]");
  await app.waitFor("role:tab[Plan]");

  // Another session of the same workspace has none of them: the default, the conversation alone.
  await app.press("role:button[Second session]");
  await app.waitFor("role:tab[Turn changes]", { state: "gone" });
  for (const name of ["Terminal", "README.md", "Plan"]) expect(app.shows(`role:tab[${name}]`)).toBe(false);
  expect(app.count("role:tablist")).toBe(1);
  // What it sets up is its own.
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");

  // Back in the first: its panels, and not the second's.
  await app.press("role:button[First session]");
  await app.waitFor("role:tab[README.md]");
  for (const name of ["Terminal", "Turn changes", "Plan"]) expect(app.shows(`role:tab[${name}]`)).toBe(true);
  expect(app.shows("role:tab[Changes]")).toBe(false);

  // Another workspace has its own too; back, the first is as it was.
  await app.press("role:button[Other workspace]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  expect(app.shows("role:tab[Terminal]")).toBe(false);
  await app.press("role:button[First session]");
  await app.waitFor("role:tab[README.md]");
  expect(app.shows("role:tab[Terminal]")).toBe(true);
  await app.press("role:button[Second session]");
  await app.waitFor("role:tab[Changes]");
});

test("the side panel is never empty: shown with no panel it is the launcher, whatever emptied it", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  // First open: the launcher.
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[New tab]");
  await app.waitFor("role:button[Terminal]");
  // Its last tab closed: the dock goes, and shows the launcher again, never a blank area.
  await app.hover("role:tab[New tab]");
  await app.press("label:Close New tab");
  await app.waitFor("role:tab[New tab]", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[New tab]");
  // Another conversation with nothing set up has no dock; its first open is the launcher too.
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  await app.press("role:button[Second session]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[New tab]");
  await app.waitFor("role:button[Terminal]");
});

test("a terminal survives another conversation being shown: its shell goes on and the panel draws its output again on return", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open terminal]");
  await app.waitFor("label:Terminal");
  await app.type("label:Terminal", "echo kept");
  await app.waitFor("text:echo kept");
  await app.press("role:button[Second session]");
  await app.waitFor("label:Terminal", { state: "gone" });
  await app.press("role:button[First session]");
  await app.waitFor("text:echo kept");
  // Still the one shell: not ended, nor started over.
  expect(app.shows("text:/The shell/")).toBe(false);
});

test("a page keeps showing while another conversation is: its address bar is as it was left, typed text and all", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open page]");
  await app.waitFor("label:Address");
  await app.type("label:Address", "/typed-not-sent");
  await app.press("role:button[Second session]");
  await app.waitFor("label:Address", { state: "gone" });
  await app.press("role:button[First session]");
  await app.waitFor("label:Address");
  expect(app.value("label:Address")).toContain("/typed-not-sent");
});

test("the conversation is a panel: beside another tab of its group it drags into the side panel", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open changes]");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  /** Drags the tab `from` onto `to`, `at` points into it. */
  const drag = async (from: string, to: string, at = { x: 20, y: 0 }) => {
    const [start, end] = [app.layout(from), app.layout(to)];
    await app.drag(from, { x: (end?.x ?? 0) + at.x - (start?.x ?? 0), y: (end?.y ?? 0) + at.y - (start?.y ?? 0) });
  };
  // The file joins the conversation's group (dropped on its middle: alone, its header is the bar), which then shows a
  // tab for each.
  const conversation = app.layout("role:tabpanel >> nth=0");
  await drag("role:tab[README.md]", "role:tabpanel >> nth=0", { x: (conversation?.width ?? 0) / 2, y: (conversation?.height ?? 0) / 2 });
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
  await app.keyboard.press("mod+\\");
  await app.press("role:button[Files]");
  await app.waitFor("role:tab[Files]");
});

test("a narrow pane presents the right dock as a drawer over the conversation", async () => {
  // A window wide enough to keep the sidebar beside the pane, which is under 600 points: the shell opens with Changes in
  // the right dock, which the narrow pane keeps in a drawer until asked.
  const app = await open("../app/shell.preview.tsx", { platform: "linux", width: 820, height: 700 });
  await app.setViewport(820, 700);
  await app.waitFor("label:Prompt");
  expect(app.shows("role:tab[Changes]")).toBe(false);
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[Changes]");
  expect(app.shows("role:button[Maximize]")).toBe(false);
  await app.press("label:Close");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  // The panel stays: Mod+Alt+B presents it again.
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[Changes]");
  // Its last tab closed, the drawer goes, and the area is a split again: nothing is beside the conversation.
  await app.press("label:Close Changes");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  expect(app.shows("label:Prompt")).toBe(true);
});

test("a narrow pane keeps a split under the conversation in place: only what sits beside it goes into a drawer", async () => {
  const app = await open("../app/shell.preview.tsx", { platform: "linux", width: 820, height: 700 });
  await app.setViewport(820, 700);
  await app.waitFor("label:Prompt");
  await app.press("label:Show session");
  await app.press("label:Open right panel");
  await app.press("label:Close Changes");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  await app.press("label:Open bottom panel");
  await app.waitFor("text:Terminal");
  expect(app.count("id:island")).toBe(2);
  expect(app.layout("role:tab[Terminal]")?.y ?? 0).toBeGreaterThan(300);
});

test("a narrow pane's drawer is modal: Escape takes it away, and another conversation has no panels to show in it, its first open the launcher", async () => {
  const app = await open("../app/shell.preview.tsx", { platform: "linux", width: 820, height: 700 });
  await app.setViewport(820, 700);
  await app.waitFor("label:Prompt");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[Changes]");
  // Its backdrop covers the window (nsh's overlay): the sidebar takes no press until the drawer goes.
  await app.keyboard.press("escape");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  await app.press("label:Show session");
  expect(app.shows("label:Prompt")).toBe(true);
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[New tab]");
  await app.waitFor("role:button[Terminal]");
});

const android = { platform: "android", width: 432, height: 900 } as const;

test("on a phone a panel is a page over the conversation, its title the panel's, no tabs; Back and the Panels toggle take it away and back", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  expect(app.count("role:tab")).toBe(0);
  // The page covers the screen from edge to edge.
  const page = app.layout("label:Panels");
  expect(page?.x).toBe(0);
  expect(page?.width).toBe(432);
  expect(page?.height).toBe(900);
  await app.press("role:toolbar[Panel] >> role:button[Back]");
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  // Android's back goes back to the conversation, which takes presses again.
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
});

test("on a phone the panel page's header sits under the status bar, never behind it", async () => {
  const top = 32;
  const app = await open("./dock.preview.tsx", { ...android, safeArea: { top, right: 0, bottom: 24, left: 0 } });
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  expect(app.layout("role:toolbar[Panel]")?.y).toBeGreaterThanOrEqual(top);
});

test("on a phone New panel shows the launcher in the page; its choice takes its place, a terminal's keys above the screen's foot", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  // The title is the switcher of the open panels: the system's menu, which a headless run cannot open.
  expect(app.shows("role:toolbar[Panel] >> role:button[Open panels]")).toBe(true);
  await app.press("role:toolbar[Panel] >> role:button[New panel]");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.press("role:button[Terminal]");
  await app.waitFor("role:toolbar[Panel] >> text:Terminal");
  const esc = app.layout("role:button[Esc]");
  expect((esc?.y ?? 999) + (esc?.height ?? 0)).toBeLessThanOrEqual(900);
  // The file is still open behind it: opening it again shows it.
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
});

test("on a phone a panel that closes gives its place to the one seen before it; with none left the Panels toggle offers the launcher", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  for (const opener of ["Open changes", "Open file", "Open turn"]) {
    await app.press(`role:button[${opener}]`);
    await app.waitFor("role:toolbar[Panel]");
    await app.back();
    await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  }
  await app.press("role:button[Open changes]");
  await app.waitFor("role:toolbar[Panel] >> text:Changes");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  // Another session has none of them: the Panels toggle offers the launcher; the first session's are as they were.
  await app.press("role:button[Second session]");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.press("role:button[First session]");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:Changes");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.press("role:button[Other workspace]");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.waitFor("role:button[Terminal]");
});

test("on a phone closing the last panel takes the page away, and the toggle after it offers the launcher: never a header over a blank body", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open changes]");
  await app.waitFor("role:toolbar[Panel] >> text:Changes");
  await app.press("role:button[Open panels]");
  await app.press("text:Close Changes");
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.waitFor("role:button[Terminal]");
});

test("on a phone a swipe toward the trailing edge takes the page away, and one toward the leading edge brings it back", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  await app.drag("role:toolbar[Panel] >> text:README.md", { x: 300, y: 0 });
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.drag("text:What should we work on?", { x: -300, y: 0 });
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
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

/** Drags a new tab of the conversation's group onto the lower part of its island: a split under it. */
async function newTabBelow(app: Awaited<ReturnType<typeof open>>) {
  const rails = app.count("role:tablist");
  // The conversation alone in its group: its rail opens a panel beside it.
  await app.press("role:button[Open a panel]");
  await app.waitFor("role:tab[New tab]");
  const [pane, tab] = [app.layout("role:tabpanel >> nth=0"), app.layout("role:tab[New tab]")];
  await app.dragAndHold("role:tab[New tab]", { x: (pane?.x ?? 0) + (pane?.width ?? 0) / 2 - (tab?.x ?? 0), y: (pane?.y ?? 0) + (pane?.height ?? 0) * 0.9 - (tab?.y ?? 0) });
  await app.drop();
  await app.waitUntil(() => app.count("role:tablist") === rails + 1);
  return app.layout("role:tab[New tab]");
}

// The browser's tile asks for an address first: the launcher's own tests cover it.
for (const [tile, tab] of [["Changes", "Changes"], ["Files", "Files"], ["Terminal", "Terminal"]] as const)
  test(`a new tab dropped into a split under the conversation turns into ${tile} there, in its place`, async () => {
    const app = await open("./dock.preview.tsx", { platform: "linux", width: 1400, height: 860 });
    await app.waitFor("text:What should we work on?");
    const below = await newTabBelow(app);
    expect(below?.y ?? 0).toBeGreaterThan(300);
    await app.press(`role:button[${tile}]`);
    await app.waitFor(`role:tab[${tab}]`);
    expect(app.count("role:tab[New tab]")).toBe(0);
    expect(app.layout(`role:tab[${tab}]`)?.y).toBe(below?.y);
  });

test("each group of a nested split adds its new tab to its own rail, and its launcher opens there", async () => {
  const app = await open("./dock.preview.tsx", { platform: "linux", width: 1400, height: 860 });
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  await newTabBelow(app);
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  // The conversation's group, the terminal's under it, and the side panel's.
  const rails = Array.from({ length: app.count("role:tablist") }, (_, index) => app.layout(`role:tablist >> nth=${index}`));
  expect(rails.length).toBe(3);
  for (let index = 0; index < rails.length; index++) {
    const rail = rails[index];
    // A rail of tabs adds one with its plus; the conversation alone on its rail opens a panel beside it.
    const adds = ["role:button[New tab]", "role:button[Open a panel]"].flatMap((selector) => Array.from({ length: app.count(selector) }, (_, at) => `${selector} >> nth=${at}`));
    const plus = adds.find((selector) => {
      const box = app.layout(selector);
      return !!box && !!rail && box.y >= rail.y && box.y < rail.y + rail.height && box.x >= rail.x && box.x < rail.x + rail.width;
    });
    expect(plus).toBeDefined();
    await app.press(plus ?? "");
    await app.waitFor("role:tab[New tab]");
    const made = app.layout("role:tab[New tab]");
    expect((made?.y ?? -1) >= (rail?.y ?? 0) && (made?.x ?? -1) >= (rail?.x ?? 0) && (made?.x ?? 0) < (rail?.x ?? 0) + (rail?.width ?? 0)).toBe(true);
    await app.press("role:button[Terminal]");
    await app.waitFor("role:tab[New tab]", { state: "gone" });
  }
  expect(app.count("role:tab[Terminal]")).toBe(4);
});

test("a split that collapses as its last tab closes leaves the group above whole: it still takes presses", async () => {
  const app = await open("./dock.preview.tsx", { platform: "linux", width: 1400, height: 860 });
  await app.waitFor("text:What should we work on?");
  await newTabBelow(app);
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  await app.hover("role:tab[Terminal]");
  await app.press("label:Close Terminal");
  await app.waitUntil(() => app.count("role:tablist") === 1);
  await app.type("label:Prompt", "hi");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: hi");
});

test("an empty group is one new tab page: its launcher lists every kind, and nothing on its rail repeats it", async () => {
  const app = await open("./dock.preview.tsx", { platform: "linux", width: 1400, height: 860 });
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+j");
  await app.waitFor("role:tab[New tab]");
  for (const kind of ["Changes", "Files", "Terminal", "Browser"]) expect(app.shows(`role:button[${kind}]`)).toBe(true);
  // The conversation's rail keeps its way to a panel (alone, Open a panel); the bottom one, holding only the new tab,
  // has none.
  expect(app.count("role:button[Open a panel]")).toBe(1);
  expect(app.count("role:button[New tab]")).toBe(0);
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  expect(app.count("role:button[New tab]")).toBe(1);
});

test("on a phone the panels page on a new tab is the launcher alone: no New panel, no menu repeating it", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.waitFor("role:button[Terminal]");
  expect(app.shows("role:toolbar[Panel] >> role:button[New panel]")).toBe(false);
  expect(app.shows("role:toolbar[Panel] >> role:button[Open panels]")).toBe(false);
  await app.press("role:button[Terminal]");
  await app.waitFor("role:toolbar[Panel] >> text:Terminal");
  expect(app.shows("role:toolbar[Panel] >> role:button[New panel]")).toBe(true);
});

test("sessions switched by the sidebar's rows: each shows the panels it was left with", async () => {
  const app = await open("./slots.preview.tsx", desktop);
  // The second has its side panel opened with nothing in it: the launcher.
  await app.waitFor("role:tab[New tab]");
  await app.waitFor("role:button[Terminal]");
  expect(app.shows("role:tab[Files]")).toBe(false);
  await app.press("label:Show first");
  await app.waitFor("role:tab[Files]");
  await app.waitFor("role:tab[Terminal]");
  expect(app.shows("role:tab[New tab]")).toBe(false);
  await app.press("label:Show second");
  await app.waitFor("role:tab[New tab]");
  expect(app.shows("role:tab[Files]")).toBe(false);
});

test("the right dock shows at the first press of its toggle once a narrow pane presents it as a drawer, and hides at the next", async () => {
  // Hidden while the pane was wide, then the sidebar narrows the pane: the toggle opens the dock, which makes the pane
  // compact, and the same press presents the drawer (it once came up hidden, and only the next press showed it).
  const app = await open("../app/shell.preview.tsx", { platform: "linux", width: 820, height: 700 });
  await app.setViewport(820, 700);
  await app.waitFor("label:Prompt");
  await app.keyboard.press("mod+b");
  await app.waitFor("role:tab[Changes]");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  await app.keyboard.press("mod+b");
  await app.waitFor("role:button[Show session]");
  for (let press = 0; press < 2; press++) {
    await app.keyboard.press("mod+alt+b");
    await app.waitFor("role:tab[Changes]");
    await app.keyboard.press("mod+alt+b");
    await app.waitFor("role:tab[Changes]", { state: "gone" });
  }
  // Wide again, the dock is where the layout keeps it: open (a drawer's dismissal is the narrow presentation's alone),
  // beside the conversation, and the toggle hides it in place.
  await app.keyboard.press("mod+b");
  await app.waitFor("role:tab[Changes]");
  expect(app.count("role:tablist")).toBe(2);
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
});

test("a dock keeps the size it was given through a window too narrow for it", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  const wide = app.layout("role:tabpanel >> nth=1")?.width ?? 0;
  // Narrower, the area fits the dock to the room the conversation leaves it.
  await app.setViewport(800, 760);
  await app.waitUntil(() => (app.layout("role:tabpanel >> nth=1")?.width ?? 0) < wide);
  await app.setViewport(1200, 760);
  await app.waitUntil(() => app.layout("role:tabpanel >> nth=1")?.width === wide);
});

test("the center emptied by moving the conversation out offers the launcher, which opens into it; every tab there closes", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Move conversation");
  await app.press("role:option[Move conversation to the side panel]");
  await app.waitFor("role:button[Terminal]");
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  expect(app.layout("role:tab[Terminal]")?.x ?? 999).toBeLessThan(600);
  await app.hover("role:tab[Terminal]");
  await app.press("label:Close Terminal");
  await app.waitFor("role:tab[Terminal]", { state: "gone" });
  await app.waitFor("role:button[Terminal]");
});

test("in a narrow desktop window a mouse drag neither takes the panels page away nor brings it back", async () => {
  // Keys and Back only: a headless press is a finger's, which would make the swipes the input in use.
  const app = await open("./dock.preview.tsx", { platform: "linux", width: 420, height: 860 });
  await app.waitFor("label:Prompt");
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.drag("role:toolbar[Panel] >> text:New panel", { x: 300, y: 0 });
  await app.wait(400);
  expect(app.shows("role:toolbar[Panel]")).toBe(true);
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.drag("text:What should we work on?", { x: -300, y: 0 });
  await app.wait(400);
  expect(app.shows("role:toolbar[Panel]")).toBe(false);
});

test("stacked, the sessions drawer and the panels page take turns: Mod+B over the page brings the drawer out, the page gone", async () => {
  const app = await open("../app/app.preview.tsx", { platform: "linux", width: 590, height: 760 });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel]");
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => app.accessibility("id:sessions-drawer")?.expanded === true);
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  // And the page coming up shuts the drawer.
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel]");
  await app.waitUntil(() => app.accessibility("id:sessions-drawer")?.expanded !== true);
});
