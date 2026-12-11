import { expect, open, test } from "nsh/test";

// The window's chrome: the band (the sidebar's top row and the tab rails along the window's top) outside the islands,
// the islands one gap apart and from the window's edges, every bar's buttons one size, no label on two lines. The sizes
// are the scale's for the input in use (the steps' presses are a finger's): the sidebar's row is the measure.
const preview = "../app/shell.preview.tsx";
const gap = 8;
/** An island's corner radius (`--radius-pane`), and a tab's, which nests in it (`ui/tab.tsx`): the tab is the difference in. */
const islandRadius = 12;
const tabRadius = 8;
/** Between two tabs, and from a rail's ends to its first tab and last control (`tabGap`). */
const tabGap = 4;
type Box = { x: number; y: number; width: number; height: number };
type App = Awaited<ReturnType<typeof open>>;

const all = (app: App, selector: string): Box[] =>
  Array.from({ length: app.count(selector) }, (_, index) => app.layout(`${selector} >> nth=${index}`)).flatMap((box) => (box && !box.hidden ? [box] : []));
const close = (a: number, b: number) => Math.abs(a - b) <= 0.5;

test("the session title reveals its workspace and machine on hover", async () => {
  const app = await open("./app.preview.tsx", { platform: "linux", width: 1000, height: 740 });
  await app.waitFor("id:session-title");
  expect(app.shows("id:title-bar >> text:preview")).toBe(false);
  await app.hover("id:session-title");
  await app.waitFor("label:Session details >> text:/work");
  await app.waitFor("label:Session details >> text:preview");
  await app.keyboard.press("escape");
  await app.press("label:Open a panel");
  await app.waitFor("role:tab[New tab]");
  // The panel opens beside the conversation, which stays alone in its group, its header the bar. A medium window shows
  // every tab in one group, the conversation's first: its own tab, whose hover is the same details.
  await app.setViewport(820, 700);
  await app.waitFor("id:session-title", { state: "gone" });
  await app.waitFor("role:tab[New session]");
  // The tab's own view, not the rail's `role:tab` box around it: a headless hover enters only the view it matches, and
  // the card's trigger is nested in that box (a real pointer hit-tests down to it).
  await app.hover("id:tab >> text:New session");
  await app.waitFor("label:Session details >> text:/work");
});

async function docked(width: number, height: number, platform: "linux" | "macos" | "windows" = "linux") {
  const app = await open(preview, { platform, width, height });
  await app.setViewport(width, height);
  await app.waitFor("label:Prompt");
  // A session has panels of its own: a terminal in a split under the conversation, then Changes beside the
  // conversation, in a group of its own above the terminal.
  await app.press("label:Show session");
  await app.press("label:Split a panel below");
  await app.waitFor("text:Terminal");
  await app.press("label:Open a panel beside");
  return app;
}
/** The band's height: the sidebar's top row's. */
const barOf = (app: App) => app.layout("id:title-bar >> nth=0")?.height ?? 0;

for (const platform of ["linux", "macos", "windows"] as const)
  for (const [width, height] of [[1400, 800], [1000, 700]] as const)
    test(`${platform} ${width}: the band is the window's top row, outside the islands, and the islands are one gap apart`, async () => {
      const app = await docked(width, height, platform);
      const bar = barOf(app);
      expect(bar).toBeGreaterThan(0);
      const bars = all(app, "id:title-bar").filter((box) => box.y < bar);
      // The sidebar's row, the conversation's rail and the rail of the group beside it.
      expect(bars.length).toBeGreaterThanOrEqual(3);
      for (const box of bars) expect([box.y, box.height]).toEqual([0, bar]);
      const islands = all(app, "id:island");
      expect(islands.length).toBe(3);
      for (const island of islands) expect(island.y).toBeGreaterThanOrEqual(bar);
      // Against the window's right and bottom edges, and between each two neighbours.
      const right = Math.max(...islands.map((box) => box.x + box.width));
      const bottom = Math.max(...islands.map((box) => box.y + box.height));
      expect(width - right).toBe(gap);
      expect(height - bottom).toBe(gap);
      const apart: number[] = [];
      for (const a of islands)
        for (const b of islands) {
          const beside = b.x > a.x + a.width - 0.5 && b.y < a.y + a.height && a.y < b.y + b.height;
          if (beside) apart.push(b.x - (a.x + a.width));
        }
      expect(apart.length).toBeGreaterThan(0);
      for (const each of apart) expect(close(each, gap)).toBe(true);
      // Under the conversation, the terminal's rail is all that lies between the two islands: a bar, as the band is.
      const [top, under] = islands.filter((box) => close(box.x, islands[0].x)).sort((a, b) => a.y - b.y);
      expect(under.y - (top.y + top.height)).toBe(bar);
    });

test("every bar's icon buttons are one size, centered on its middle line", async () => {
  const app = await docked(1400, 800);
  const sizes = new Set<string>();
  // The session's title is a button too (it opens its details), a text one, not an icon.
  const title = app.layout("id:session-title");
  for (const box of all(app, "id:title-bar")) {
    const buttons = all(app, "role:button").filter((each) => !(title && each.x <= title.x && each.x + each.width >= title.x + title.width && each.y <= title.y && each.y + each.height >= title.y + title.height)).filter((each) => each.x >= box.x && each.x + each.width <= box.x + box.width + 0.5 && each.y >= box.y && each.y + each.height <= box.y + box.height + 0.5);
    for (const button of buttons) {
      sizes.add(`${button.width}x${button.height}`);
      expect(close(button.y + button.height / 2, box.y + box.height / 2)).toBe(true);
    }
  }
  // The band's icon buttons and its menu triggers: one square size (the tabs' close buttons are in tabs, not bars).
  expect([...sizes]).toHaveLength(1);
});

test("tabs are one height on every rail, and a long name truncates on one line", async () => {
  const app = await docked(1000, 700);
  const tabs = all(app, "id:tab");
  expect(tabs.length).toBeGreaterThanOrEqual(2);
  expect(new Set(tabs.map((tab) => tab.height)).size).toBe(1);
  expect(tabs[0].height).toBeLessThan(barOf(app));
});

for (const width of [640, 1000])
  test(`at ${width} points no label in a tab, button or bar runs to a second line`, async () => {
    const app = await docked(width, 700);
    // A line of the bars' type is under 20 points: two would be over 26.
    const lines = (selector: string) => all(app, selector).filter((box) => box.height > 26);
    expect(lines("id:tab >> text:/.+/")).toEqual([]);
    expect(lines("id:title-bar >> text:/.+/")).toEqual([]);
  });

test("the sidebar's edge lies in the seam under the band, and a double press gives the sidebar its width back", async () => {
  const app = await docked(1400, 800);
  const bar = barOf(app);
  const handle = app.layout("label:Resize the sidebar");
  const side = app.layout("id:title-bar >> nth=0");
  if (!handle || !side) throw new Error("no sidebar edge");
  expect(handle.y).toBe(bar);
  expect(handle.x).toBeLessThan(side.x + side.width + gap / 2);
  await app.drag("label:Resize the sidebar", { x: 60, y: 0 });
  expect(app.layout("id:title-bar >> nth=0")?.width).toBeGreaterThan(side.width);
  await app.press("label:Resize the sidebar");
  await app.press("label:Resize the sidebar");
  expect(app.layout("id:title-bar >> nth=0")?.width).toBe(side.width);
});

/** Every rail on screen, each with its island under it and what lies over it (the window's top or another island). */
function rails(app: App) {
  const islands = all(app, "id:island");
  return all(app, "id:tab").flatMap((tab) => {
    const under = islands.find((box) => tab.x >= box.x && tab.x < box.x + box.width && box.y > tab.y && !islands.some((other) => other !== box && other.y > tab.y && other.y < box.y && tab.x >= other.x && tab.x < other.x + other.width));
    if (!under) return [];
    const over = islands.filter((box) => tab.x >= box.x && tab.x < box.x + box.width && box.y + box.height <= tab.y).map((box) => box.y + box.height);
    return [{ tab, under, top: Math.max(0, ...over) }];
  });
}

// Every shape the area takes: one group, a split side by side, one over another, and one nested in another.
const shapes: [string, (app: App) => Promise<void>][] = [
  ["one group", async () => {}],
  ["left and right", async (app) => void (await app.keyboard.press("mod+\\"))],
  ["top and bottom", async (app) => void (await app.press("label:Split a panel below"))],
  ["nested", async (app) => {
    await app.press("label:Split a panel below");
    await app.waitFor("text:Terminal");
    await app.keyboard.press("mod+\\");
  }],
];
for (const [shape, make] of shapes)
  test(`${shape}: every rail is one bar, its tabs with the same room over and under them, whatever is above it`, async () => {
    const app = await open(preview, { platform: "linux", width: 1400, height: 800 });
    await app.waitFor("label:Prompt");
    // A session has no panels of its own yet: its conversation alone.
    await app.press("label:Show session");
    await make(app);
    await app.wait(200);
    const bar = barOf(app);
    const found = rails(app);
    expect(found.length).toBeGreaterThanOrEqual(shape === "one group" ? 0 : 1);
    for (const { tab, under, top } of found) {
      // The rail fills what lies between: a bar from the window's top or the island over it to its own island.
      expect(under.y - top).toBe(bar);
      expect(tab.y - top).toBe(under.y - (tab.y + tab.height));
    }
    // The rails, top and lower alike, are the band's bars: one height.
    expect(new Set(all(app, "id:title-bar").map((box) => box.height))).toEqual(new Set([bar]));
  });

test("a tab's corners nest in its island's: its radius is the island's less its distance in from the island's edge", async () => {
  const app = await docked(1400, 800);
  const islands = all(app, "id:island");
  for (const tab of all(app, "id:tab")) {
    const island = islands.find((box) => tab.x >= box.x && tab.x < box.x + box.width && box.y > tab.y);
    if (!island) throw new Error("a tab over no island");
    const firstOnRail = !all(app, "id:tab").some((other) => close(other.y, tab.y) && other.x < tab.x && other.x >= island.x);
    if (firstOnRail) expect(tab.x - island.x).toBe(islandRadius - tabRadius);
  }
});

test("the band's text shares one type and one middle line: the sidebar's name, the header's title and the tabs' names", async () => {
  const app = await docked(1400, 800);
  const bar = barOf(app);
  const texts = ["id:title-bar >> text:/.+/", "id:tab >> text:/.+/"].flatMap((selector) =>
    Array.from({ length: app.count(selector) }, (_, index) => `${selector} >> nth=${index}`),
  );
  const band = texts.flatMap((selector) => {
    const box = app.layout(selector);
    return box && !box.hidden && box.y < bar ? [{ box, style: app.spanStyle(selector) }] : [];
  });
  expect(band.length).toBeGreaterThanOrEqual(3);
  // One size and leading, centered on one line: one baseline.
  expect(new Set(band.map(({ style }) => `${style.fontSize}/${style.lineHeight}`)).size).toBe(1);
  for (const { box } of band) expect(close(box.y + box.height / 2, bar / 2)).toBe(true);
});

test("the tab shown in each group wears its island's surface and the others the ground, as the rail's selection says", async () => {
  const app = await docked(1400, 800);
  // The bottom rail's New tab, the first: the conversation alone in its group opens a panel instead.
  await app.press("label:New tab >> nth=0");
  await app.waitFor("id:tab >> text:New tab");
  const filled = Array.from({ length: app.count("id:tab") }, (_, index) => app.viewStyle(`id:tab >> nth=${index}`)?.backgroundColor !== undefined);
  // The strip's Terminal behind its New tab, and the shown New tab and Changes.
  expect(filled).toEqual([false, true, true]);
});

/** The shell, docked, counting the layout glides it asks for (`LayoutAnimation.configureNext`). */
async function counting(options: { reducedMotion?: boolean } = {}) {
  const glides = { count: 0 };
  const app = await open(preview, { platform: "linux", width: 1400, height: 800, ...options, modules: { nsh: { "LayoutAnimation.configureNext": () => void glides.count++ } } });
  await app.waitFor("label:Prompt");
  return { app, glides };
}

test("what a pointer asks of the docks glides: Maximize, a tab's close", async () => {
  const { app, glides } = await counting();
  await app.press("label:Split a panel below");
  await app.waitFor("text:Terminal");
  const before = glides.count;
  await app.press("label:Maximize >> nth=0");
  await app.waitFor("label:Restore");
  await app.press("label:Restore");
  await app.press("label:Close Terminal");
  await app.waitFor("text:Terminal", { state: "gone" });
  expect(glides.count).toBe(before + 3);
});

test("a glide waits while a turn streams: it would animate the growing rows with the layout", async () => {
  const { app, glides } = await counting();
  await app.type("label:Prompt", "/wait");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Stop]");
  await app.press("label:Maximize >> nth=0");
  await app.waitFor("label:Restore");
  expect(glides.count).toBe(0);
  await app.keyboard.press("escape");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.press("label:Restore");
  await app.waitFor("label:Maximize >> nth=0");
  expect(glides.count).toBe(1);
});

// A turn running is when the sidebar is toggled most: the conversation's streaming rule holds the docks' glides back, never
// the sidebar's, by button or by Mod+B.
test("the sidebar slides while a turn streams, from its button and from Mod+B", async () => {
  const { app, glides } = await counting();
  await app.type("label:Prompt", "/wait");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Stop]");
  await app.press("label:Hide sidebar");
  await app.waitFor("label:Show sidebar");
  expect(glides.count).toBe(1);
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Hide sidebar");
  expect(glides.count).toBe(2);
});

test("under reduced motion the same presses change the layout at once", async () => {
  const { app, glides } = await counting({ reducedMotion: true });
  await app.press("label:Maximize >> nth=0");
  await app.waitFor("label:Restore");
  expect(glides.count).toBe(0);
});

// The sidebar's button and its edge's snap glide: one layout, its frames sprung on the UI thread (a glide never fades,
// so the panes beside it keep their content as it is, whatever the dock holds). A frame-scoped slide re-laid the panes
// every frame, terminals and editors included, and stuttered.
test("the sidebar's button and its edge's snap glide, the panes' content kept", async () => {
  const { app, glides } = await counting();
  await app.press("label:Split a panel below");
  await app.waitFor("text:Terminal");
  const before = glides.count;
  await app.press("label:Hide sidebar");
  await app.waitFor("label:Show sidebar");
  // Once it has slid away under the pane's edge, out of layout and the accessibility tree.
  await app.wait(600);
  expect(all(app, "text:Koi")).toEqual([]);
  await app.press("label:Show sidebar");
  await app.waitFor("label:Hide sidebar");
  const width = app.layout("id:title-bar >> nth=0")?.width ?? 0;
  await app.drag("label:Resize the sidebar", { x: 40, y: 0 });
  await app.drag("label:Resize the sidebar", { x: -(width + 80), y: 0 });
  await app.waitFor("label:Show sidebar");
  // Hide, show, and the snap shut: one glide each.
  expect(glides.count).toBe(before + 3);
  expect(app.shows("text:Terminal")).toBe(true);
});

// A medium window (the user's tiled one) shows the panels as tabs of one group beside the sessions sidebar, and keeps
// them so as the sidebar comes and goes: the window's width decides, never the room the sidebar leaves the pane.
test("in a medium window, hiding and showing the sidebar keeps the panels as they are, and the sidebar", async () => {
  const app = await open("../app/app.preview.tsx", { platform: "linux", width: 757, height: 927 });
  await app.setViewport(757, 927);
  await app.waitFor("label:Prompt");
  await app.keyboard.press("mod+`");
  await app.waitFor("text:Terminal");
  const islands = () => all(app, "id:island").length;
  const rails = () => app.count("role:tablist");
  expect([islands(), rails()]).toEqual([1, 1]);
  await app.press("label:Hide sidebar");
  await app.waitFor("label:Show sidebar");
  expect([islands(), rails()]).toEqual([1, 1]);
  await app.press("label:Show sidebar");
  await app.waitFor("label:Hide sidebar");
  expect(all(app, "text:Koi").length).toBe(1);
  expect(app.layout("id:title-bar >> nth=0")?.x).toBe(0);
  expect([islands(), rails()]).toEqual([1, 1]);
  expect(app.shows("text:Terminal")).toBe(true);
});

test("Mod+B slides the sidebar as its button does", async () => {
  const glides = { count: 0 };
  const app = await open("../../app.tsx", { platform: "linux", width: 1400, height: 800, modules: { nsh: { "LayoutAnimation.configureNext": () => void glides.count++ } } });
  await app.waitFor("label:Hide sidebar");
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Show sidebar");
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Hide sidebar");
  expect(glides.count).toBe(2);
});

for (const [platform, bar, title] of [["linux", 0.5, 1], ["macos", 0.5, 1], ["windows", 1, 0.5]] as const)
  test(`${platform}: a window without the focus dims its chrome as the OS does, and comes back with it`, async () => {
    const app = await docked(1400, 800, platform);
    const opacity = () => ({ bar: app.viewStyle("id:bar >> nth=0")?.effectiveOpacity, title: app.viewStyle("text:Koi")?.opacity });
    expect(opacity()).toEqual({ bar: 1, title: 1 });
    await app.setLifecycle("inactive");
    await app.waitUntil(() => opacity().bar === bar && opacity().title === title);
    await app.setLifecycle("active");
    await app.waitUntil(() => opacity().bar === 1 && opacity().title === 1);
  });

// Every Appearance a split can be seen in: the rails, the rail between islands and the one gap follow the tokens in each.
for (const density of ["comfortable", "compact"] as const)
  for (const corners of ["rounded", "subtle", "square"] as const)
    for (const pane of ["inset", "flush"] as const)
      for (const reducedMotion of [false, true])
        test(`${density}, ${corners}, ${pane}${reducedMotion ? ", reduced motion" : ""}: a top and bottom split keeps one rail and one gap`, async () => {
          const storage = { appearance: JSON.stringify({ density, corners, pane }) };
          const app = await open(preview, { platform: "linux", width: 1400, height: 800, storage, reducedMotion });
          await app.waitFor("label:Prompt");
          await app.press("label:Show session");
          await app.press("label:Open a panel beside");
          await app.press("label:Split a panel below");
          await app.waitFor("text:Terminal");
          const bar = barOf(app);
          expect(new Set(all(app, "id:title-bar").map((box) => box.height))).toEqual(new Set([bar]));
          const islands = all(app, "id:island");
          expect(islands.length).toBe(3);
          const [top, under] = islands.filter((box) => close(box.x, islands[0].x)).sort((a, b) => a.y - b.y);
          // The lower rail is all that lies between the two cards, its tab on its middle.
          expect(under.y - (top.y + top.height)).toBe(bar);
          const tab = all(app, "id:tab").find((box) => box.y > top.y + top.height && box.y < under.y);
          if (!tab) throw new Error("no tab between the islands");
          expect(close(tab.y - (top.y + top.height), under.y - (tab.y + tab.height))).toBe(true);
          // One gap: from the window's right and bottom edges, and between the cards side by side; none when flush.
          const right = Math.max(...islands.map((box) => box.x + box.width));
          const bottom = Math.max(...islands.map((box) => box.y + box.height));
          const side = islands.find((box) => box.x >= top.x + top.width - 0.5);
          if (!side) throw new Error("no side island");
          const gaps = [1400 - right, 800 - bottom, side.x - (top.x + top.width)];
          if (pane === "flush") expect(gaps).toEqual([0, 0, 0]);
          else {
            expect(gaps[0]).toBeGreaterThan(0);
            for (const each of gaps) expect(close(each, gaps[0])).toBe(true);
            // The first tab nests in its island's corner, a tab's gap in.
            expect(tab.x - under.x).toBe(tabGap);
          }
        });
