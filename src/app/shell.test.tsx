import { expect, open, test } from "nsh/test";
import { targetTokens } from "../theme/tokens";

// The shell lays itself out by the room it has, and its gestures act only where they belong (`app.preview.tsx`: an
// echo machine's session, never a real agent).
const preview = "./app.preview.tsx";
const portrait = { platform: "android", width: 390, height: 844 } as const;
const landscape = { platform: "android", width: 844, height: 390 } as const;
/** An unfolded foldable or a tablet: room for the sidebar beside the session on both axes. */
const unfolded = { platform: "android", width: 1100, height: 800 } as const;
type App = Awaited<ReturnType<typeof open>>;

/** The sidebar's foot. */
const sidebar = "role:button[Settings]";
/** The stacked header's sessions button. Headless Android draws both the system header's (`headerLeft`, first) and the
 * desktops' `header` (second), the latter over the former, so a press on the first is refused as covered (nsh 0.9's
 * `ERR_NSH_TEST_COVERED`); a phone shows only the system header's. Both pop to the sessions, so the test presses the second. */
const sessions = "role:button[Sessions] >> nth=1";
/** The stacked layout's sessions: the stack's root page, which the session is pushed on. Under the session it takes no
 * part in what the screen shows or reads, so it answers nothing until it is the page on top. */
const drawer = "id:sessions-page";
const drawerOut = (app: App) => app.accessibility(drawer)?.expanded === true;
const drawerShut = (app: App) => app.accessibility(drawer)?.expanded !== true;

test("a phone is stacked on either side, the sessions the stack's root page; unfolded, the sidebar sits beside the session", async () => {
  const tall = await open(preview, portrait);
  await tall.waitFor("label:Prompt", { timeout: 10_000 });
  expect(tall.shows(sessions)).toBe(true);
  expect(drawerShut(tall)).toBe(true);

  // On its side the phone is wide but short: a docked sidebar would leave the session too little (`structure()`).
  const turned = await open(preview, landscape);
  await turned.waitFor("label:Prompt", { timeout: 10_000 });
  expect(turned.shows(sessions)).toBe(true);
  expect(turned.count(sidebar)).toBe(0);

  const wide = await open(preview, unfolded);
  await wide.waitFor("label:Prompt", { timeout: 10_000 });
  await wide.waitFor(sidebar);
  expect(wide.shows(sessions)).toBe(false);
  expect(wide.shows(drawer)).toBe(false);
  expect(wide.count(sidebar)).toBe(1);
  const side = wide.layout(sidebar);
  const main = wide.layout("id:main-pane");
  if (!side || !main) throw new Error("no layout");
  expect(side.x).toBeLessThan(main.x);
});

test("unfolding the phone keeps the session as it was: the draft typed in it stays", async () => {
  const app = await open(preview, portrait);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.type("label:Prompt", "half a thought");
  await app.setViewport(unfolded.width, unfolded.height);
  await app.waitFor(sidebar);
  expect(app.value("label:Prompt")).toBe("half a thought");
  await app.setViewport(390, 844);
  await app.waitFor(sessions);
  expect(drawerShut(app)).toBe(true);
  expect(app.value("label:Prompt")).toBe("half a thought");
});

test("the sessions are the stack's root page as wide as the window: the sessions button and Back pop to it, a new session pushes the session", async () => {
  const app = await open(preview, portrait);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.press(sessions);
  await app.waitUntil(() => drawerOut(app));
  expect(app.layout(drawer)).toMatchObject({ x: 0, width: 390 });
  // The list has no way to close: it is the root, and the session is a push on it.
  expect(app.shows("role:button[Close sidebar]")).toBe(false);
  expect(app.shows("role:button[Hide sidebar]")).toBe(false);
  await app.press("role:button[New session]");
  await app.waitUntil(() => drawerShut(app));
  await app.waitFor("label:Prompt");
  await app.back();
  await app.waitUntil(() => drawerOut(app));
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

test("a narrow desktop window's mouse drag selects and scrolls: it never flings the drawer out", async () => {
  const app = await open(preview, { platform: "linux", width: 390, height: 844 });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.drag("id:main-pane", { x: 300 });
  expect(drawerShut(app)).toBe(true);
});

test("a narrow desktop window has no panel beside the page: Mod+B and Escape take turns between the session and the sessions", async () => {
  const app = await open(preview, { platform: "linux", width: 480, height: 800 });
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  // A mouse is in use: its move is what the shell hears (a headless press is a touch's).
  await app.hover("label:Prompt");
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => drawerOut(app));
  // The window's width, as a page, with nothing of the session beside it.
  expect(app.layout(drawer)).toMatchObject({ x: 0, width: 480 });
  expect(app.count("id:drawer-scrim")).toBe(0);
  await app.keyboard.press("escape");
  await app.waitUntil(() => drawerShut(app));
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => drawerOut(app));
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => drawerShut(app));
  // The header's button pops to the sessions, as the swipe back does on a phone.
  await app.press(sessions);
  await app.waitUntil(() => drawerOut(app));
});

test("Android Back dismisses a dialog before the page and leaves the root to the system", async () => {
  const app = await open(preview, portrait);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.press(sessions);
  await app.waitUntil(() => drawerOut(app));
  await app.keyboard.press("mod+k");
  await app.waitFor("label:Command palette");
  await app.back();
  await app.waitFor("label:Command palette", { state: "gone" });
  expect(drawerOut(app)).toBe(true);
  // The sessions are the root: Back has nowhere to go and leaves it to the system.
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
  expect(drawerOut(app)).toBe(true);
});

test("Android Back dismisses the panel menu, Settings pages, then the open panel", async () => {
  const app = await open(preview, portrait);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.press("role:button[Panels] >> nth=0");
  await app.waitFor("role:toolbar[Panel] >> text:New panel");
  await app.press("role:button[Changes]");
  await app.waitFor("role:toolbar[Panel] >> text:Changes");
  await app.press("role:toolbar[Panel] >> role:button[Open panels]");
  await app.waitFor("text:Close Changes");
  await app.back();
  await app.waitFor("text:Close Changes", { state: "gone" });
  expect(app.shows("role:toolbar[Panel] >> text:Changes")).toBe(true);
  await app.keyboard.press("mod+,");
  await app.waitFor("label:Appearance");
  expect(app.shows("role:toolbar[Panel]")).toBe(false);
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  await app.back();
  await app.waitFor("label:Appearance");
  await app.back();
  await app.waitFor("role:toolbar[Panel] >> text:Changes");
  await app.back();
  await app.waitFor("role:toolbar[Panel]", { state: "gone" });
  expect(drawerShut(app)).toBe(true);
  // The session is a push on the sessions: one more Back pops to them, and then it is the system's.
  await app.back();
  await app.waitUntil(() => drawerOut(app));
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

// The reveal's strength is bound to one animated value, which headless runs do not report (`viewStyle` gives what the app
// set); what they can see is that the layers draw nothing at rest and are never in the sessions' page.
test("the page's blur is the session page's, drawing nothing at rest, and the sessions page has no fill of its own", async () => {
  const app = await open(preview, portrait);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  expect(app.count("id:page-blur")).toBe(0);
  await app.press(sessions);
  await app.waitUntil(() => drawerOut(app));
  expect(app.shows(`${drawer} >> id:page-blur`)).toBe(false);
  expect(app.viewStyle(drawer)?.backgroundColor ?? undefined).toBeUndefined();
});

test("Back on a Settings page goes back page by page to where Settings was opened: the sessions", async () => {
  const app = await open(preview, portrait);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  await app.press(sessions);
  await app.waitUntil(() => drawerOut(app));
  await app.press(sidebar);
  await app.waitFor("label:Appearance");
  await app.waitUntil(() => drawerShut(app));
  await app.press("label:Appearance");
  await app.waitFor("text:Accent");
  await app.back();
  await app.waitFor("label:Appearance");
  await app.back();
  await app.waitUntil(() => drawerOut(app));
  // The session is still under it, one pop away.
  await app.press("role:button[New session]");
  await app.waitFor("label:Prompt");
});

// Every header takes its height from one token pair (`headerHeight`: the bar, short in a short room), so the rows side
// by side share one height and one middle, whatever the room and the input.
test("the sidebar's and the main pane's top rows share one height and one middle in every room", async () => {
  const rooms = [
    // A wide, short touch window (a foldable on its side with a keyboard cover): side by side, every bar the short one.
    { size: { platform: "android", width: 1300, height: 420 } as const, bar: targetTokens("android", "touch")["bar-short"] },
    { size: { platform: "android", width: 775, height: 930 } as const, bar: targetTokens("android", "touch").bar },
    { size: { platform: "android", width: 914, height: 1463 } as const, bar: targetTokens("android", "touch").bar },
    { size: { width: 1400, height: 900 } as const },
    { size: { width: 1000, height: 700 } as const },
    { size: { width: 1300, height: 460 } as const },
  ];
  for (const room of rooms) {
    const app = await open(preview, room.size);
    await app.waitFor("label:Prompt", { timeout: 10_000 });
    const side = app.layout("id:title-bar >> nth=0");
    const main = app.layout("id:title-bar >> nth=1");
    if (!side || !main) throw new Error(`no bars at ${room.size.width}x${room.size.height}`);
    expect(side.x).toBeLessThan(main.x);
    expect(side.y + side.height / 2).toBe(main.y + main.height / 2);
    if (room.bar) expect([side.height, main.height]).toEqual([room.bar, room.bar]);
  }
});
