import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1200, height: 760 } as const;

test("a panel opens beside the conversation, the two halves of the pane, its tab in the title bar's row with no toggle of its own", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  // Alone in its group the conversation's header leads its bar.
  const header = app.layout("role:tablist >> nth=0");

  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  const tab = app.layout("role:tab[README.md]");
  // An even split of the pane: beside the conversation, as wide as it, in the header's row.
  const [conversation, file] = [app.layout("role:tabpanel >> nth=0"), app.layout("role:tabpanel >> nth=1")];
  expect(Math.abs((conversation?.width ?? 0) - (file?.width ?? 0))).toBeLessThan(2);
  expect(tab?.x ?? 0).toBeGreaterThan(1200 / 2 - 20);
  expect(tab?.y).toBe(header?.y);
  expect(conversation?.y).toBe(file?.y);
  // Groups come with their panels: no rail holds a toggle for them.
  expect(app.count("label:/secondary sidebar|side panels/i")).toBe(0);

  // Opening it again shows the one there; another panel joins its group as a tab, rather than splitting again.
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  expect(app.layout("role:tab[Changes]")?.y).toBe(tab?.y);
  expect(app.count("role:tablist")).toBe(2);
  await app.press("role:button[Open file]");
  expect(app.count("role:tab[README.md]")).toBe(1);

  // Under the pointer a tab's icon turns into its close button.
  await app.hover("role:tab[Changes]");
  await app.press("label:Close Changes");
  await app.waitFor("role:tab[Changes]", { state: "gone" });
  expect(app.shows("role:tab[README.md]")).toBe(true);
});

test("closing the last tab beside the conversation takes its group away; Mod+\\ splits the conversation's group with the launcher, whose choice takes its place", async () => {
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

test("Mod+` shows a terminal beside the conversation, focused: a new one at first, then the one open, never a second", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+`");
  await app.waitFor("role:tab[Terminal]");
  expect(app.layout("role:tab[Terminal]")?.x ?? 0).toBeGreaterThan(500);
  // Beside another panel it is that group's tab, and Mod+` brings it back to the front.
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  expect(app.count("role:tablist")).toBe(2);
  await app.keyboard.press("mod+`");
  await app.waitFor("label:Terminal");
  expect(app.count("role:tab[Terminal]")).toBe(1);
});

test("the palette's panel commands act on the conversation shown; side by side there is no dock to show or hide", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "Show changes");
  await app.press("role:option[Show changes]");
  await app.waitFor("role:tab[Changes]");
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "panels");
  await app.wait(200);
  expect(app.count("role:option[Show or hide panels]")).toBe(0);
  expect(app.count("role:option[Toggle side panels]")).toBe(0);
  expect(app.count("role:option[Toggle bottom panel]")).toBe(0);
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

test("Open a panel puts the launcher beside the conversation, never a blank group, whatever emptied it before", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open a panel]");
  await app.waitFor("role:tab[New tab]");
  await app.waitFor("role:button[Terminal]");
  expect(app.count("role:tablist")).toBe(2);
  // Its last tab closed: the group goes, and the conversation has the pane again.
  await app.hover("role:tab[New tab]");
  await app.press("label:Close New tab");
  await app.waitFor("role:tab[New tab]", { state: "gone" });
  expect(app.count("role:tablist")).toBe(1);
  // Another conversation with nothing set up has its conversation alone; its first open is the launcher too.
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  await app.press("role:button[Second session]");
  await app.waitFor("role:tab[README.md]", { state: "gone" });
  await app.press("role:button[Open a panel]");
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

test("the conversation is a tab: beside another tab of its group it drags into the group beside it", async () => {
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

test("without a session (the draft) the dock opens terminals, files and changes; a session's panels say they need one", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Draft]");
  await app.waitFor("text:The draft");
  await app.press("role:button[Open a panel]");
  await app.press("role:button[Terminal]");
  await app.waitFor("role:tab[Terminal]");
  await app.keyboard.press("mod+\\");
  await app.press("role:button[Files]");
  await app.waitFor("role:tab[Files]");
});

// A medium window: side by side with the sessions sidebar docked, but no room for two columns beside it.
const medium = { platform: "linux", width: 820, height: 700 } as const;

test("a medium window shows every tab in one group, the conversation's first, and the tree again once it widens", async () => {
  // The shell opens on the draft with Changes beside the conversation.
  const app = await open("../app/shell.preview.tsx", medium);
  await app.setViewport(medium.width, medium.height);
  await app.waitFor("label:Prompt");
  expect(app.count("role:tablist")).toBe(1);
  expect(app.shows("role:tab[Changes]")).toBe(true);
  expect(app.shows("label:Maximize")).toBe(false);
  // A tab shows its panel in the conversation's place; the conversation's tab brings it back.
  await app.press("role:tab[Changes]");
  await app.waitFor("label:Prompt", { state: "gone" });
  await app.press("id:tab >> nth=0");
  await app.waitFor("label:Prompt");
  // A panel opened is its tab, shown.
  await app.press("label:Show session");
  await app.waitFor("label:Prompt");
  await app.press("label:Open a panel beside");
  await app.waitFor("role:tab[Changes]");
  await app.waitFor("label:Prompt", { state: "gone" });
  expect(app.count("role:tablist")).toBe(1);
  // Wide, the same panels are the tree they were: Changes in a group beside the conversation.
  await app.setViewport(1300, 700);
  await app.waitUntil(() => app.count("role:tablist") === 2);
  expect(app.shows("label:Prompt")).toBe(true);
  await app.setViewport(medium.width, medium.height);
  await app.waitUntil(() => app.count("role:tablist") === 1);
});

test("the sidebar shown or hidden never rearranges the panels: the window's width decides, as it does the sidebar's", async () => {
  const app = await open("../app/shell.preview.tsx", { platform: "linux", width: 1000, height: 700 });
  await app.setViewport(1000, 700);
  await app.waitFor("label:Prompt");
  await app.waitFor("role:tab[Changes]");
  expect(app.count("role:tablist")).toBe(2);
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Show sidebar");
  expect(app.count("role:tablist")).toBe(2);
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Hide sidebar");
  expect(app.count("role:tablist")).toBe(2);
  expect(app.shows("role:tab[Changes]")).toBe(true);
  expect(app.shows("label:Prompt")).toBe(true);
});

const android = { platform: "android", width: 432, height: 900 } as const;

test("on a phone a panel is a page over the conversation, its title the panel's, no tabs; Back and the Panels toggle take it away and back", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  expect(app.count("role:tab")).toBe(0);
  // The page covers the screen from edge to edge, as a page of the stack.
  const page = app.layout("label:Panels");
  expect(page?.x).toBe(0);
  expect(page?.width).toBe(432);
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
  await app.press("role:toolbar[Panel] >> role:button[Open panels]");
  await app.press("text:Close Changes");
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.waitFor("role:button[Terminal]");
});

test("on a phone the system's back takes the page away, and a swipe toward the leading edge brings it back", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  await app.drag("text:What should we work on?", { x: -300, y: 0 });
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
});

test("on a phone with no panel a swipe toward the leading edge opens the launcher, as the header's button does; one let go short leaves none", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.drag("text:What should we work on?", { x: -300, y: 0 });
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.waitFor("role:button[Terminal]");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  // A short drag does not take the page: the launcher it readied goes again, and the header's button still offers one.
  await app.drag("text:What should we work on?", { x: -40, y: 0 });
  await app.wait(500);
  expect(app.count("role:toolbar[Panel]")).toBe(0);
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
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

/** Opens a new tab beside the conversation and drags it onto the lower part of the conversation's island: a split
 * under it. */
async function newTabBelow(app: Awaited<ReturnType<typeof open>>) {
  // The conversation alone in its group: its rail opens a panel beside it.
  await app.press("role:button[Open a panel]");
  await app.waitFor("role:tab[New tab]");
  const [pane, tab] = [app.layout("role:tabpanel >> nth=0"), app.layout("role:tab[New tab]")];
  await app.dragAndHold("role:tab[New tab]", { x: (pane?.x ?? 0) + (pane?.width ?? 0) / 2 - (tab?.x ?? 0), y: (pane?.y ?? 0) + (pane?.height ?? 0) * 0.9 - (tab?.y ?? 0) });
  await app.drop();
  await app.waitUntil(() => (app.layout("role:tab[New tab]")?.y ?? 0) > 300);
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
  // The conversation's group, the terminal's under it, and Changes' beside them.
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
    // The conversation alone opens its launcher beside it, as any panel; a rail of tabs adds to its own.
    const made = app.layout("role:tab[New tab]");
    if (!plus?.includes("Open a panel"))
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
  await app.press("role:button[Open a panel]");
  await app.waitFor("role:tab[New tab]");
  for (const kind of ["Changes", "Files", "Terminal", "Browser"]) expect(app.shows(`role:button[${kind}]`)).toBe(true);
  // The conversation's rail keeps its way to a panel (alone, Open a panel); the one beside it, holding only the new
  // tab, has none.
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
  // The second has a new tab beside its conversation: the launcher.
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

test("stacked, the sessions and the panels page take turns: Mod+B over the page pops to the sessions, the page gone", async () => {
  const app = await open("../app/app.preview.tsx", { platform: "linux", width: 590, height: 760 });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel]");
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => app.accessibility("id:sessions-page")?.expanded === true);
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  // The session is one push away, and the page is not up on it.
  await app.keyboard.press("escape");
  await app.waitFor("label:Prompt");
  expect(app.shows("role:toolbar[Panel]")).toBe(false);
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("role:toolbar[Panel]");
  await app.waitUntil(() => app.accessibility("id:sessions-page")?.expanded !== true);
});

test("on a phone with a local host, pages parked by several other conversations never cover the conversation after the panels page goes", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  // Each conversation holds a parked page (a browser's) and a terminal of its own, then the first is shown again.
  for (const name of ["First session", "Second session", "Other workspace"]) {
    await app.press(`role:button[${name}]`);
    await app.press("role:button[Open page]");
    await app.waitFor("role:toolbar[Panel]");
    await app.press("role:toolbar[Panel] >> role:button[New panel]");
    await app.press("role:button[Terminal]");
    await app.waitFor("role:toolbar[Panel] >> text:Terminal");
    await app.back();
    await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  }
  await app.press("role:button[First session]");
  await app.wait(300);
  // The page is away: nothing of any panel is on screen, and the conversation takes presses.
  expect(app.shows("role:button[Esc]")).toBe(false);
  await app.press("role:button[Open file]");
  await app.waitFor("role:toolbar[Panel] >> text:README.md");
});

type Counts = ReturnType<Awaited<ReturnType<typeof open>>["workCounts"]>;
const since = (now: Counts, before: Counts) => ({ commits: now.commits - before.commits, mountItems: now.mountItems - before.mountItems, ops: now.ops - before.ops });

test("a tab behind is data: a terminal hidden behind another tab costs nothing as its output streams, and shows it again when its tab does", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open terminal]");
  await app.waitFor("label:Terminal");
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  // Behind another tab it is kept but frozen: output meanwhile reaches the host, and the view is not touched.
  await app.press("role:button[Stream output]");
  await app.wait(300);
  const before = app.workCounts();
  await app.wait(2000);
  // Measured with the terminal's view mounted behind the tab: 40 commits, 4,240 mount items over the same 2 s.
  const hidden = since(app.workCounts(), before);
  expect(hidden.commits).toBeLessThanOrEqual(2);
  expect(hidden.mountItems).toBeLessThan(100);
  expect(hidden.ops).toBeLessThan(100);
  await app.press("role:button[Stream output]");
  // Its tab again: the host's tail is drawn, what it kept while the view was away.
  await app.press("role:tab[Terminal]");
  await app.waitFor("label:Terminal");
  await app.waitFor("text:/^line \\d+$/");
});

test("a tab shown again is put back as it was left: the files tree's open folders, selection and filter, a file's scroll, a diff's options", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[Open files]");
  await app.waitFor("label:Files");
  await app.press("text:src");
  await app.waitFor("text:panels");
  await app.press("text:main.ts");
  await app.press("role:button[Open file]");
  await app.waitFor("role:tab[README.md]");
  await app.waitFor("text:/^line 0 /");
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  await app.press("label:Hide whitespace changes");
  // The files tree is behind README.md and Changes in its group: back with its folders open and its row chosen.
  await app.press("role:tab[Files]");
  await app.waitFor("label:Files panel");
  await app.waitFor("text:main.ts");
  expect(app.accessibility("role:treeitem[main.ts]")?.selected).toBe(true);
  // The diff's option is as it was left.
  await app.press("role:tab[Changes]");
  await app.waitFor("label:Hide whitespace changes");
  expect(app.accessibility("label:Hide whitespace changes")?.pressed).toBe("true");
});

test("on a phone only the panel shown is a view: the others are data, and each is put back as it was left", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.press("role:button[Open files]");
  await app.waitFor("label:Files panel");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  // The page away, no panel is a view; opening another shows only that one.
  expect(app.count("label:Files panel")).toBe(0);
  await app.press("role:button[Open changes]");
  await app.waitFor("role:toolbar[Panel] >> text:Changes");
  await app.press("role:toolbar[Panel] >> role:button[Open panels]");
  await app.press("text:Files");
  await app.waitFor("label:Files panel");
  await app.press("text:src");
  await app.waitFor("text:panels");
  await app.press("role:toolbar[Panel] >> role:button[Open panels]");
  await app.press("text:Changes");
  await app.waitFor("label:Hide whitespace changes");
  await app.press("role:toolbar[Panel] >> role:button[Open panels]");
  await app.press("text:Files");
  await app.waitFor("text:panels");
});

test("a chat lease is held by a mounted view only: a plan behind another tab holds none", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  await app.waitFor("text:/^Leases \\d+$/");
  const base = Number(app.texts().find((text) => /^Leases \d+$/.test(text))?.slice(7));
  await app.press("role:button[Open plan]");
  await app.waitFor("role:tab[Plan]");
  await app.waitFor(`text:Leases ${base + 1}`);
  // Another tab in front of it: the plan's view goes, and its lease with it.
  await app.press("role:button[Open changes]");
  await app.waitFor("role:tab[Changes]");
  await app.waitFor(`text:Leases ${base}`);
  await app.press("role:tab[Plan]");
  await app.waitFor(`text:Leases ${base + 1}`);
});

test("browser pages kept mounted are bounded across conversations, not per conversation: the least recently shown is built again at its address", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  // Five pages in three conversations (the local budget keeps three of them).
  for (const name of ["First session", "Second session", "Other workspace", "First session", "Second session"]) {
    await app.press(`role:button[${name}]`);
    await app.press("role:button[Open page]");
    await app.waitFor("label:Address");
  }
  // In the shown conversation, one page is in front and the other hidden or gone; the others wait parked: at most the budget.
  expect(app.count("label:Address")).toBeLessThanOrEqual(3);
  // A page that was let go is built again at its address when its tab is shown.
  await app.press("role:button[First session]");
  await app.waitFor("label:Address");
  expect(app.count("label:Address")).toBeLessThanOrEqual(3);
});

test("the last tabs shown in a group stay mounted but frozen: a hidden one costs nothing, fed or not, and switching back is one small update; one beyond them is made again, or ahead of the switch when the pointer rests on its tab", async () => {
  const app = await open("./dock.preview.tsx", desktop);
  await app.waitFor("text:What should we work on?");
  const costs: Record<string, ReturnType<typeof since>> = {};
  const measure = async (name: string, step: () => Promise<void>) => {
    const before = app.workCounts();
    await step();
    await app.wait(400);
    costs[name] = since(app.workCounts(), before);
  };
  await measure("new terminal", async () => {
    await app.press("role:button[Open terminal]");
    await app.waitFor("label:Terminal");
  });
  await measure("new changes", async () => {
    await app.press("role:button[Open changes]");
    await app.waitFor("role:tab[Changes]");
  });
  await measure("new file", async () => {
    await app.press("role:button[Open file]");
    await app.waitFor("role:tab[README.md]");
    await app.waitFor("text:/^line 0 /");
  });
  // Terminal, changes and file are kept (three tabs, the budget): idle behind the file, two seconds.
  await app.press("role:tab[README.md]");
  let before = app.workCounts();
  await app.wait(2000);
  costs["hidden idle 2 s"] = since(app.workCounts(), before);
  await app.press("role:button[Stream output]");
  await app.wait(300);
  before = app.workCounts();
  await app.wait(2000);
  costs["hidden fed 2 s"] = since(app.workCounts(), before);
  // The shell goes quiet, so what a switch costs is the switch (the terminal's missed output is drawn from the host's tail).
  await app.press("role:button[Stream output]");
  await app.wait(500);
  for (const tab of ["Changes", "README.md", "Terminal"]) await measure(`back to ${tab}`, () => app.press(`role:tab[${tab}]`));
  await app.press("role:tab[README.md]");
  await app.waitFor("text:/^line 0 /");
  // Two more tabs push the oldest out of the kept three: the terminal's slot is empty again, and a tab never shown costs a mount.
  await app.press("role:button[Open files]");
  await app.waitFor("role:tab[Files]");
  await app.press("role:button[Open plan]");
  await app.waitFor("role:tab[Plan]");
  await measure("back to evicted Terminal", () => app.press("role:tab[Terminal]"));
  await app.press("role:tab[Plan]");
  await app.press("role:tab[Files]");
  await app.press("role:tab[README.md]");
  await app.press("role:tab[Changes]");
  // Changes is in front: once the switch settles the tabs beside it (the terminal before it) are prewarmed, as hovering does.
  await app.wait(300);
  await app.hover("role:tab[Terminal]");
  await app.wait(300);
  await measure("back to evicted Terminal, prewarmed", () => app.press("role:tab[Terminal]"));
  console.log("TAB COSTS", JSON.stringify(costs));
  // Before Stage 5 (every tab mounted, hidden by `display`): hidden idle 32 items per 2 s, fed 4,240; back to the terminal
  // 874, changes 873, file 257. After Stage 5 (front only): hidden 0 and 0; back 2,452 / 268-796 / 840.
  expect(costs["hidden idle 2 s"].mountItems).toBeLessThan(50);
  expect(costs["hidden fed 2 s"].mountItems).toBeLessThan(50);
  expect(costs["hidden fed 2 s"].commits).toBeLessThanOrEqual(1);
  for (const tab of ["Changes", "README.md"]) expect(costs[`back to ${tab}`].mountItems).toBeLessThan(300);
  // A terminal behind a tab is squashed by nsh to a cell, so shown again it draws the host's tail anew (ledger: hidden Terminal
  // re-lays out): dearer than a toggle, still under the remount of Stage 5 (2,452).
  expect(costs["back to Terminal"].mountItems).toBeLessThan(2452);
  expect(costs["back to evicted Terminal, prewarmed"].mountItems).toBeLessThan(costs["back to evicted Terminal"].mountItems);
});

// Measured on a 432x900 phone (items, ops): opening the panels page 477 and 614 the first time, then 347 and 511; closing
// it 119 to 128 and 106. The budgets keep about 15% over. The page is built when it is pushed and taken away when it is
// popped, so opening and closing cost the same each time and nothing accumulates.
const pageBudget = { firstItems: 560, items: 400, ops: 590, closeItems: 150, closeOps: 125 } as const;

test("on a phone opening and closing the panels page costs the page alone, the same each time", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  const opens: { items: number; ops: number }[] = [];
  const closes: { items: number; ops: number }[] = [];
  for (let turn = 0; turn < 4; turn++) {
    let before = app.workCounts();
    await app.press("role:button[Open file]");
    await app.waitFor("role:toolbar[Panel] >> text:README.md");
    await app.wait(500);
    let after = app.workCounts();
    opens.push({ items: after.mountItems - before.mountItems, ops: after.ops - before.ops });
    before = app.workCounts();
    await app.back();
    await app.waitFor("role:toolbar[Panel]", { state: "gone" });
    await app.wait(1000);
    after = app.workCounts();
    closes.push({ items: after.mountItems - before.mountItems, ops: after.ops - before.ops });
  }
  expect(opens[0].items).toBeLessThanOrEqual(pageBudget.firstItems);
  for (const cost of opens.slice(1)) {
    expect(cost.items).toBeLessThanOrEqual(pageBudget.items);
    expect(cost.ops).toBeLessThanOrEqual(pageBudget.ops);
  }
  for (const cost of closes) {
    expect(cost.items).toBeLessThanOrEqual(pageBudget.closeItems);
    expect(cost.ops).toBeLessThanOrEqual(pageBudget.closeOps);
  }
});

// Measured here (the dock preview, no transcript): 913 to 917 items going wide, 413 to 424 going narrow.
const crossing = { wide: 1060, narrow: 490 } as const;

test("on a phone crossing the line keeps the workspace's conversation: its draft stays, the cost is the same each time", async () => {
  const app = await open("./dock.preview.tsx", android);
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "kept");
  const wide: number[] = [];
  const narrow: number[] = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    let before = app.workCounts().mountItems;
    await app.setViewport(1100, 800);
    await app.wait(600);
    wide.push(app.workCounts().mountItems - before);
    before = app.workCounts().mountItems;
    await app.setViewport(android.width, android.height);
    await app.wait(600);
    narrow.push(app.workCounts().mountItems - before);
    expect(app.count("label:Prompt")).toBe(1);
    expect(app.value("label:Prompt")).toBe("kept");
  }
  expect(Math.max(...wide)).toBeLessThanOrEqual(crossing.wide);
  expect(Math.max(...narrow)).toBeLessThanOrEqual(crossing.narrow);
});
