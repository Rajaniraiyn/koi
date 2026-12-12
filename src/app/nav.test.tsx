import { expect, open, test } from "nsh/test";

// Stacked, the sessions are a drawer over the conversation's page, which is the stack's only page in every room
// (`nav.ts`, `sessions-drawer.tsx`). The tests read the stack by what Back does, since a push that should not have been
// is one more Back to the session (`nav.preview.tsx`: two sessions of an echo machine, and buttons that choose them as
// rows do).
const preview = "./nav.preview.tsx";
const portrait = { platform: "android", width: 390, height: 844 } as const;
const landscape = { platform: "android", width: 844, height: 390 } as const;
const unfolded = { platform: "android", width: 1100, height: 800 } as const;
type App = Awaited<ReturnType<typeof open>>;

/** The sessions' drawer, which answers `expanded` as it is open; the sidebar's foot is in it, one view whatever the room. */
const list = "id:sessions-drawer";
const sidebar = "role:button[Settings]";
const sessions = "role:button[Sessions] >> nth=1";
const listUp = (app: App) => app.accessibility(list)?.expanded === true;
/** The drawer is shut, the session's page in view. */
const sessionUp = (app: App) => !listUp(app) && app.shows("label:Prompt");

async function start(size: Parameters<typeof open>[1] = portrait) {
  const app = await open(preview, size);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  return app;
}

test("switching sessions pushes nothing: the stack has one page, and Back leaves it to the system", async () => {
  const app = await start();
  expect(sessionUp(app)).toBe(true);
  await app.press("Open second");
  await app.press("Open first");
  await app.press("Open second");
  await app.wait(300);
  expect(sessionUp(app)).toBe(true);
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

test("choosing from the drawer shuts it on the session, and the sidebar is built once", async () => {
  const app = await start();
  await app.press(sessions);
  await app.waitUntil(() => listUp(app));
  expect(app.count(sidebar)).toBe(1);
  for (let turn = 0; turn < 3; turn++) {
    await app.press(turn % 2 ? "Open first" : "Open second");
    await app.waitUntil(() => sessionUp(app));
    await app.press(sessions);
    await app.waitUntil(() => listUp(app));
    expect(app.count(sidebar)).toBe(1);
  }
  await app.back();
  await app.waitUntil(() => sessionUp(app));
});

test("the sessions button, Mod+B and Escape take turns between the drawer and the session", async () => {
  const app = await start();
  await app.press(sessions);
  await app.waitUntil(() => listUp(app));
  await app.keyboard.press("escape");
  await app.waitUntil(() => sessionUp(app));
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => listUp(app));
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => sessionUp(app));
});

/** What a size change costs what the shell adds to the conversation's page: layout and the viewport's windowing of the
 * drawer, the sidebar and the stack, a few dozen items; a page built again would cost hundreds (the sidebar's list, the
 * session's page). The conversation's own relayout is not the shell's and is not small (the session's page is on top
 * now, where it was once under the sessions' list): it is what `nav-bare.preview.tsx` costs, the same page alone, which the
 * app's cost is measured over. Measured at 390x844 and 844x390: the page alone 65 to 244 items a turn, the app 80 to 258. */
const resizeCost = 60;
const turns = [landscape, portrait, { width: 420, height: 900 }, portrait, landscape, portrait].map((size) => [size.width, size.height] as const);

/** The mount items each of `turns` costs `app`, after a first turn that settles what the first frames left to do. */
async function turned(app: App) {
  await app.setViewport(landscape.width, landscape.height);
  await app.setViewport(portrait.width, portrait.height);
  await app.wait(500);
  const costs: number[] = [];
  for (const [width, height] of turns) {
    const before = app.workCounts().mountItems;
    await app.setViewport(width, height);
    await app.wait(300);
    costs.push(app.workCounts().mountItems - before);
  }
  return costs;
}

test("turning a phone or resizing a narrow window builds no page again: the shell adds little to the page's own relayout", async () => {
  const app = await start();
  const page = await turned(await open("./nav-bare.preview.tsx", portrait));
  const costs = await turned(app);
  const added = costs.map((cost, turn) => cost - page[turn]);
  if (Math.max(...added) > resizeCost) console.log(JSON.stringify({ added, page, costs }));
  expect(Math.max(...added)).toBeLessThanOrEqual(resizeCost);
  await app.waitUntil(() => sessionUp(app));
  // The sidebar is out of layout while the drawer is shut: opened, there is one of it.
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => listUp(app));
  expect(app.count(sidebar)).toBe(1);
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => sessionUp(app));
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

test("crossing the line puts the sidebar beside the session, the draft stays, and each crossing costs the same", async () => {
  const app = await start();
  await app.type("label:Prompt", "half a thought");
  const costs: number[] = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    const before = app.workCounts().mountItems;
    await app.setViewport(unfolded.width, unfolded.height);
    await app.waitFor(sidebar);
    // The sidebar is one view in either room (the drawer's or the docked one), and the stack has one page.
    expect(app.count(sidebar)).toBe(1);
    expect(app.layout(sidebar)?.x ?? Infinity).toBeLessThan(app.layout("id:main-pane")?.x ?? 0);
    await app.setViewport(portrait.width, portrait.height);
    await app.waitUntil(() => sessionUp(app));
    costs.push(app.workCounts().mountItems - before);
  }
  expect(app.value("label:Prompt")).toBe("half a thought");
  // Nothing accumulates: the second and the third crossing cost the same.
  expect(costs[2]).toBeLessThanOrEqual(costs[1] * 1.05);
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

/** A plain resize inside a room builds nothing: the core is sent a few ops (frames, the text input's caret view made
 * anew: `nsh-upstream.md`), and the mount items are the frames of what is laid out again, which grow with the views the
 * window holds. Measured (before the drawer came back): wide 89 (width) and 55 (height) items, stacked session 115 and 60,
 * each 7 to 9 ops; the budgets keep about 15% over. */
const plain = { ops: 11, wideWidth: 105, wideHeight: 65, sessionWidth: 135, sessionHeight: 70 } as const;

async function resized(app: App, sizes: [number, number][]) {
  const costs: { size: string; items: number; ops: number }[] = [];
  for (const [width, height] of sizes) {
    const before = app.workCounts();
    await app.setViewport(width, height);
    await app.wait(400);
    const after = app.workCounts();
    costs.push({ size: `${width}x${height}`, items: after.mountItems - before.mountItems, ops: after.ops - before.ops });
  }
  return costs;
}

/** What went over `ops` or `items` in `costs`, as the text a failure shows: which resize and what it cost. */
const over = (costs: Awaited<ReturnType<typeof resized>>, items: number) => JSON.stringify(costs.filter((cost) => cost.ops > plain.ops || cost.items > items));

test("a plain resize inside a room is layout only: a few ops and a bounded number of frames, wide and stacked", async () => {
  const wide = await start({ platform: "linux", width: 1100, height: 760 });
  // The first resize of a room settles what the first frames left to do (the window's late ops): it is not a plain one.
  await resized(wide, [[1050, 760], [1100, 760]]);
  expect(over(await resized(wide, [[1000, 760], [1100, 760], [900, 760], [1100, 760]]), plain.wideWidth)).toBe("[]");
  expect(over(await resized(wide, [[1100, 700], [1100, 760], [1100, 640], [1100, 760]]), plain.wideHeight)).toBe("[]");

  const phone = await start();
  await resized(phone, [[400, 844], [390, 844]]);
  expect(over(await resized(phone, [[420, 844], [390, 844], [450, 844], [390, 844]]), plain.sessionWidth)).toBe("[]");
  await resized(phone, [[390, 820], [390, 844]]);
  expect(over(await resized(phone, [[390, 800], [390, 844], [390, 700], [390, 844]]), plain.sessionHeight)).toBe("[]");
});

/** Crossing the line puts the sidebar beside the session's conversation, which stays, or in the drawer over it; what is
 * built is the sidebar where the room puts it. Measured in this preview (two sessions, no transcript) with the list a page:
 * 1,003 to 1,022 items going wide, 729 going narrow; the budgets keep about 15% over, to be measured again with the drawer. */
const line = { wide: 1180, narrow: 840 } as const;

test("crossing the line costs the sidebar and the layout, not the conversation: the same each time, within budget", async () => {
  const app = await start();
  await app.type("label:Prompt", "kept across");
  await app.setViewport(1100, 800);
  await app.waitFor(sidebar);
  await app.setViewport(portrait.width, portrait.height);
  await app.waitUntil(() => sessionUp(app));
  await app.wait(500);
  const wide: number[] = [];
  const narrow: number[] = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    let before = app.workCounts().mountItems;
    await app.setViewport(1100, 800);
    await app.waitFor(sidebar);
    await app.wait(500);
    wide.push(app.workCounts().mountItems - before);
    before = app.workCounts().mountItems;
    await app.setViewport(portrait.width, portrait.height);
    await app.waitUntil(() => sessionUp(app));
    await app.wait(500);
    narrow.push(app.workCounts().mountItems - before);
  }
  expect(Math.max(...wide)).toBeLessThanOrEqual(line.wide);
  expect(Math.max(...narrow)).toBeLessThanOrEqual(line.narrow);
  expect(app.count("label:Prompt")).toBe(1);
  expect(app.value("label:Prompt")).toBe("kept across");
});
