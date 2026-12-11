import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
type Frame = { x: number; y: number; width: number; height: number };

const phones = [
  { platform: "android", width: 390, height: 844 },
  { platform: "ios", width: 390, height: 844 },
] as const;
const desktops = [
  { platform: "macos", width: 1200, height: 800 },
  { platform: "linux", width: 1200, height: 800 },
] as const;

const first = "Sidebar rows and grouping";
const second = "Composer pill at rest";

async function ready(app: App) {
  await app.waitFor(`text:${first}`);
  await app.waitFor("text:Show 2 more");
}

function frame(app: App, selector: string): Frame {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`${selector} is not on screen`);
  return layout;
}

/** Every sidebar line, top to bottom. */
const rows = (app: App) => Array.from({ length: app.count("id:sidebar-row") }, (_, index) => `id:sidebar-row >> nth=${index}`);

/** The line a text sits on. */
function rowOf(app: App, text: string) {
  const at = frame(app, `text:${text}`);
  const middle = at.y + at.height / 2;
  const found = rows(app).find((row) => {
    const each = frame(app, row);
    return each.y <= middle && middle <= each.y + each.height;
  });
  if (!found) throw new Error(`no row holds ${text}`);
  return found;
}

const between = (above: Frame, below: Frame) => below.y - (above.y + above.height);

for (const size of [...phones, ...desktops]) {
  const touch = size.platform === "android" || size.platform === "ios";

  test(`${size.platform} at ${size.width}: rows a few points apart, bare at rest, groups further apart under quiet headings`, async () => {
    const app = await open("./list.preview.tsx", size);
    await ready(app);
    // No line has a fill at rest: the sidebar's material (or the drawer's blur) shows through.
    for (const row of rows(app)) expect(app.viewStyle(row)?.backgroundColor ?? null).toBeNull();
    // A session's line: a navigation item, 36 with a pointer (roomier than the headings' dense row), the OS's touch
    // target with a finger.
    const one = frame(app, rowOf(app, first));
    const two = frame(app, rowOf(app, second));
    expect(one.height).toBeGreaterThanOrEqual(touch ? 44 : 36);
    if (!touch) expect(frame(app, "label:Collapse nsh").height).toBeLessThan(one.height);
    // Rows of one group: 2 to 4 points apart, so each hover and selection keeps its shape.
    const gap = between(one, two);
    expect(gap).toBeGreaterThanOrEqual(2);
    expect(gap).toBeLessThanOrEqual(4);
    // Groups: 12 to 16 points apart. "nsh"'s heading follows "koi"'s "Show 2 more".
    const groups = between(frame(app, rowOf(app, "Show 2 more")), frame(app, "label:Collapse nsh"));
    expect(groups).toBeGreaterThanOrEqual(12);
    expect(groups).toBeLessThanOrEqual(16);
    // The heading is quieter than its sessions: a smaller size, and its name starts on their marks' edge, the titles
    // after the marks.
    expect(app.spanStyle("text:nsh").fontSize).toBeLessThan(app.spanStyle(`text:${first}`).fontSize);
    const mark = frame(app, `${rowOf(app, first)} >> id:sidebar-mark`);
    expect(frame(app, "text:nsh").x).toBe(mark.x);
    expect(frame(app, `text:${first}`).x).toBeGreaterThan(mark.x + mark.width);
    // The open session takes the one selected fill.
    await app.press(`text:${second}`);
    await app.waitUntil(() => !!app.viewStyle(rowOf(app, second))?.backgroundColor);
    expect(app.viewStyle(rowOf(app, first))?.backgroundColor ?? null).toBeNull();
  });
}

for (const size of desktops) {
  test(`${size.platform}: a pointer's hover washes a row; leaving takes it away`, async () => {
    const app = await open("./list.preview.tsx", size);
    await ready(app);
    await app.hover(`text:${first}`);
    await app.waitUntil(() => !!app.viewStyle(rowOf(app, first))?.backgroundColor);
    await app.hover(`text:${second}`);
    await app.waitUntil(() => !app.viewStyle(rowOf(app, first))?.backgroundColor);
  });
}

for (const size of phones) {
  test(`${size.platform}: a long press gives the session's sheet; a sideways swipe does nothing to the row`, async () => {
    const app = await open("./list.preview.tsx", size);
    await ready(app);
    const before = frame(app, `text:${first}`);
    await app.drag(`text:${first}`, { x: -200 });
    expect(app.shows("role:button[Delete]")).toBe(false);
    expect(frame(app, `text:${first}`).x).toBe(before.x);
    await app.longPress(`text:${first}`);
    await app.waitFor(`label:${first} >> text:Delete session…`);
    expect(app.menu()).toBeNull();
  });
}

test("a folded workspace keeps its count and most urgent state; many machines fold the same way", async () => {
  const app = await open("./list.preview.tsx", desktops[0]);
  await ready(app);
  await app.press("label:Collapse nsh");
  await app.waitFor("text:GTK menu anchoring", { state: "gone" });
  // Its three sessions, one waiting on an approval.
  await app.waitFor("label:Expand nsh >> text:3");
  expect(app.shows("label:Expand nsh >> label:Needs approval")).toBe(true);
  await app.press("label:Expand nsh");
  await app.waitFor("text:GTK menu anchoring");
  // "Show 2 more" lists the rest of koi's eight.
  expect(app.shows("text:Terminal docked at the bottom")).toBe(false);
  await app.press("text:Show 2 more");
  await app.waitFor("text:Terminal docked at the bottom");
  await app.press("text:Show less");
  await app.waitFor("text:Terminal docked at the bottom", { state: "gone" });
});

test("a pointer resting on a row reads its session ahead; before any hover nothing is read", async () => {
  const app = await open("./list.preview.tsx", { platform: "macos", width: 1200, height: 800 });
  await ready(app);
  expect(app.storage().prefetched).toBeUndefined();
  await app.hover(`text:${first}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(JSON.parse(app.storage().prefetched ?? "[]").length).toBeGreaterThan(0);
});
