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
/** Above and below a strip's tabs (`stripMargin`). */
const stripMargin = 2;
type Box = { x: number; y: number; width: number; height: number };
type App = Awaited<ReturnType<typeof open>>;

const all = (app: App, selector: string): Box[] =>
  Array.from({ length: app.count(selector) }, (_, index) => app.layout(`${selector} >> nth=${index}`)).flatMap((box) => (box && !box.hidden ? [box] : []));
const close = (a: number, b: number) => Math.abs(a - b) <= 0.5;

async function docked(width: number, height: number, platform: "linux" | "macos" | "windows" = "linux") {
  const app = await open(preview, { platform, width, height });
  await app.setViewport(width, height);
  await app.waitFor("label:Prompt");
  await app.press("label:Show session");
  await app.press("label:Open bottom panel");
  await app.waitFor("text:Terminal");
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
      // The sidebar's row, the conversation's rail and the side panel's rail.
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
      // Under the conversation, the bottom dock's strip on the ground: the room between the two islands is the gap and a
      // tab with its strip's margins, no bar's height.
      const [top, under] = islands.filter((box) => close(box.x, islands[0].x)).sort((a, b) => a.y - b.y);
      const tab = all(app, "id:tab").find((box) => box.y > top.y + top.height && box.y < under.y);
      if (!tab) throw new Error("no tab between the islands");
      expect(under.y - (top.y + top.height)).toBeLessThanOrEqual(gap + tab.height + 2 * stripMargin);
    });

test("every bar's icon buttons are one size, centered on its middle line", async () => {
  const app = await docked(1400, 800);
  const sizes = new Set<string>();
  for (const box of all(app, "id:title-bar")) {
    const buttons = all(app, "role:button").filter((each) => each.x >= box.x && each.x + each.width <= box.x + box.width + 0.5 && each.y >= box.y && each.y + each.height <= box.y + box.height + 0.5);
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

test("a strip between islands is its tabs and their margins: its tabs on its middle, a gap apart, a gap from its ends", async () => {
  const app = await docked(1400, 800);
  await app.press("id:strip >> label:New tab");
  await app.waitFor("id:tab >> text:New tab");
  const strip = app.layout("id:strip");
  if (!strip) throw new Error("no strip");
  const islands = all(app, "id:island");
  const under = islands.find((box) => close(box.y, strip.y + strip.height));
  if (!under) throw new Error("no island under the strip");
  const tabs = all(app, "id:tab").filter((box) => box.y >= strip.y && box.y < strip.y + strip.height).sort((a, b) => a.x - b.x);
  expect(tabs.length).toBe(2);
  // No taller than its content: a tab and the margins over and under it.
  expect(strip.height).toBe(tabs[0].height + 2 * stripMargin);
  for (const tab of tabs) expect(close(tab.y + tab.height / 2, strip.y + strip.height / 2)).toBe(true);
  // The first tab a gap from the start, the second a gap after it, the strip's last button a gap from the end.
  expect(tabs[0].x - under.x).toBe(tabGap);
  expect(tabs[1].x - (tabs[0].x + tabs[0].width)).toBe(tabGap);
  const buttons = all(app, "id:strip >> role:button");
  const end = Math.max(...buttons.map((box) => box.x + box.width));
  expect(under.x + under.width - end).toBe(tabGap);
  const first = Math.min(...buttons.map((box) => box.x));
  expect(first - (tabs[1].x + tabs[1].width)).toBe(tabGap);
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
  await app.press("id:strip >> label:New tab");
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

test("what a pointer asks of the layout glides: the sidebar's buttons, the secondary sidebar's toggle, Maximize, a tab's close", async () => {
  const { app, glides } = await counting();
  await app.press("label:Hide sidebar");
  await app.waitFor("label:Show sidebar");
  expect(glides.count).toBe(1);
  await app.press("label:Show sidebar");
  await app.waitFor("label:Hide sidebar");
  expect(glides.count).toBe(2);
  await app.press("label:Hide secondary sidebar");
  await app.waitFor("label:Show secondary sidebar");
  expect(glides.count).toBe(3);
  await app.press("label:Show secondary sidebar");
  await app.press("label:Open bottom panel");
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
  await app.press("label:Hide sidebar");
  await app.waitFor("label:Show sidebar");
  expect(glides.count).toBe(0);
  await app.keyboard.press("escape");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.press("label:Hide secondary sidebar");
  await app.waitFor("label:Show secondary sidebar");
  expect(glides.count).toBe(1);
});

test("under reduced motion the same presses change the layout at once", async () => {
  const { app, glides } = await counting({ reducedMotion: true });
  await app.press("label:Hide sidebar");
  await app.waitFor("label:Show sidebar");
  await app.press("label:Hide secondary sidebar");
  await app.waitFor("label:Show secondary sidebar");
  expect(glides.count).toBe(0);
});

test("the sidebar's edge snaps shut and open with a glide, and follows the pointer between without one", async () => {
  const { app, glides } = await counting();
  const width = app.layout("id:title-bar >> nth=0")?.width ?? 0;
  await app.drag("label:Resize the sidebar", { x: 40, y: 0 });
  expect(glides.count).toBe(0);
  await app.drag("label:Resize the sidebar", { x: -(width + 40), y: 0 });
  await app.waitFor("label:Show sidebar");
  expect(glides.count).toBe(1);
});

test("Mod+B shows and hides the sidebar at once: a keystroke never waits on motion", async () => {
  const glides = { count: 0 };
  const app = await open("../../app.tsx", { platform: "linux", width: 1400, height: 800, modules: { nsh: { "LayoutAnimation.configureNext": () => void glides.count++ } } });
  await app.waitFor("label:Hide sidebar");
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Show sidebar");
  await app.keyboard.press("mod+b");
  await app.waitFor("label:Hide sidebar");
  expect(glides.count).toBe(0);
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
