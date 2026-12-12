import { expect, open, test } from "nsh/test";

// Layout is decided by space (width, height) and input (finger or pointer), never by "Android": every size below is the
// same Android app. A phone is stacked (its sessions in a drawer); a room with width and height to spare docks the
// sidebar, on a tablet, an unfolded foldable and an external display alike; the input in use never changes the drawer, a
// pointer's and a finger's fill the window alike; and a window that changes size decides again live.
const preview = "./app.preview.tsx";
const sizes = {
  portrait: { width: 412, height: 915 },
  landscape: { width: 915, height: 412 },
  unfolded: { width: 1800, height: 2200 },
  tablet: { width: 1280, height: 800 },
  desktop: { width: 1920, height: 1080 },
} as const;
type App = Awaited<ReturnType<typeof open>>;

/** The sidebar's foot, which only a docked sidebar lays out. */
const sidebar = "role:button[Settings]";
/** The stacked header's sessions button. Headless Android draws the system header's and the page's own (the latter over
 * the former); the desktops have the page's alone. */
const sessions = "role:button[Sessions] >> nth=1";
const desktopSessions = "role:button[Sessions]";
const drawer = "id:sessions-drawer";
const drawerOut = (app: App) => app.accessibility(drawer)?.expanded === true;
const drawerShut = (app: App) => app.accessibility(drawer)?.expanded !== true;

async function start(size: { width: number; height: number }, platform: "android" | "linux" | "macos" | "windows" = "android") {
  const app = await open(preview, { platform, ...size });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  return app;
}

for (const [name, size] of Object.entries(sizes) as [keyof typeof sizes, (typeof sizes)[keyof typeof sizes]][]) {
  const stacked = name === "portrait" || name === "landscape";
  test(`android ${name} ${size.width}x${size.height}: ${stacked ? "stacked, the sessions in a drawer" : "the sidebar docked beside the session"}`, async () => {
    const app = await start(size);
    if (stacked) {
      expect(app.shows(sessions)).toBe(true);
      expect(app.count(sidebar)).toBe(0);
      expect(drawerShut(app)).toBe(true);
    } else {
      await app.waitFor(sidebar);
      expect(app.shows(sessions)).toBe(false);
      expect(app.shows(drawer)).toBe(false);
      const side = app.layout(sidebar);
      const main = app.layout("id:main-pane");
      if (!side || !main) throw new Error("no layout");
      expect(side.x).toBeLessThan(main.x);
    }
  });
}

test("the drawer fills a phone's window on either side", async () => {
  for (const size of [sizes.portrait, sizes.landscape]) {
    const app = await start(size);
    await app.press(sessions);
    await app.waitUntil(() => drawerOut(app));
    expect(app.layout(drawer)).toMatchObject({ x: 0, width: size.width });
  }
});

// A headless Android has no mouse (`app.hover` refuses a phone), so the pointer's half is checked where one can hover: the
// same stacked rooms on a desktop OS. The input decides gestures (`direct()`), never the pages: a pointer has the same
// page as a finger, and no panel with the session beside it.
test("a pointer's drawer is the same as a finger's in the phone's rooms, with no panel and no scrim", async () => {
  for (const size of [sizes.portrait, sizes.landscape]) {
    const app = await start(size, "linux");
    expect(app.shows(desktopSessions)).toBe(true);
    await app.hover("label:Prompt");
    await app.keyboard.press("mod+b");
    await app.waitUntil(() => drawerOut(app));
    expect(app.layout(drawer)).toMatchObject({ x: 0, width: size.width });
    expect(app.count("id:drawer-scrim")).toBe(0);
  }
});

test("the layout is the room's, not the OS's: every platform decides alike at each size", async () => {
  for (const platform of ["android", "linux", "macos", "windows"] as const)
    for (const [name, size] of Object.entries(sizes)) {
      const app = await start(size, platform);
      const docked = name !== "portrait" && name !== "landscape";
      expect({ platform, name, docked: app.count(sidebar) > 0 }).toEqual({ platform, name, docked });
    }
});

test("a window that changes size decides again: a fold, a rotation, a display switch", async () => {
  const app = await start(sizes.portrait);
  expect(app.shows(sessions)).toBe(true);
  // Unfolded, then onto an external display, then back to the phone on its side and upright.
  for (const [size, docked] of [[sizes.unfolded, true], [sizes.desktop, true], [sizes.landscape, false], [sizes.tablet, true], [sizes.portrait, false]] as const) {
    await app.setViewport(size.width, size.height);
    await app.waitUntil(() => (app.count(sidebar) > 0) === docked);
    expect(app.shows(sessions)).toBe(!docked);
    if (!docked) expect(drawerShut(app)).toBe(true);
  }
});

test("width docks the sidebar at any aspect ratio; only a short window of medium width, a phone on its side, stacks", async () => {
  // Ultrawide and square, tall and narrow: the room, not the ratio, decides.
  for (const [width, height, docked] of [[2560, 1080, true], [1000, 1000, true], [700, 1000, true], [1600, 440, true], [915, 412, false], [840, 479, false], [599, 1000, false]] as const) {
    const app = await start({ width, height });
    expect({ width, height, docked: app.count(sidebar) > 0 }).toEqual({ width, height, docked });
  }
});

// The model sheet is one height whatever it holds, so switching harness (rows of another count, a missing effort row)
// never resizes it under its slide. (No test raises a soft keyboard, `nsh-upstream.md` "nsh test can't simulate a soft
// keyboard": the wait for it is `ui/sheet.tsx`'s `afterKeyboard`, which with none up opens the sheet at once.)
test("the model sheet keeps its height as the harness tab changes", async () => {
  const app = await open("../conversation/session.preview.tsx", { platform: "android" });
  await app.press("label:Prompt >> nth=0");
  await app.waitFor("role:button[Model] >> nth=0");
  await app.press("role:button[Model] >> nth=0");
  await app.waitFor("label:Models >> role:header[Claude Code]");
  const height = app.layout("label:Models sheet height")?.y;
  await app.press("label:Models >> role:button[Codex]");
  await app.waitFor("label:Models >> role:header[Codex]");
  expect(app.layout("label:Models sheet height")?.y).toBe(height);
  await app.press("label:Models >> role:button[Claude Code]");
  await app.press("label:Models >> role:button[Older Claude Code models]");
  await app.waitFor("label:Models >> text:Opus 4.7");
  expect(app.layout("label:Models sheet height")?.y).toBe(height);
});
