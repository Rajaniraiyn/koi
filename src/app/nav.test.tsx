import { expect, open, test } from "nsh/test";

// Stacked, navigation is the platform's: the sessions list is the stack's root page and the session is one constant page
// pushed on it (`nav.ts`). The tests read the stack by what Back does, since a push that should not have been is one
// more Back to the session (`nav.preview.tsx`: two sessions of an echo machine, and buttons that choose them as rows do).
const preview = "./nav.preview.tsx";
const portrait = { platform: "android", width: 390, height: 844 } as const;
const landscape = { platform: "android", width: 844, height: 390 } as const;
const unfolded = { platform: "android", width: 1100, height: 800 } as const;
type App = Awaited<ReturnType<typeof open>>;

/** The sessions list, the root page; the sidebar's foot is in it, one view whatever the room. */
const list = "id:sessions-page";
const sidebar = "role:button[Settings]";
const listUp = (app: App) => app.accessibility(list)?.expanded === true;
/** The session's page is on top; the list under it takes no part in what the screen shows or reads. */
const sessionUp = (app: App) => !app.accessibility(list) && app.shows("label:Prompt");

async function start(size: Parameters<typeof open>[1] = portrait) {
  const app = await open(preview, size);
  await app.waitFor("label:Prompt", { timeout: 10_000 });
  return app;
}

test("switching sessions on the session's page pushes nothing: one Back reaches the list", async () => {
  const app = await start();
  expect(sessionUp(app)).toBe(true);
  await app.press("Open second");
  await app.press("Open first");
  await app.press("Open second");
  await app.wait(300);
  expect(sessionUp(app)).toBe(true);
  await app.back();
  await app.waitUntil(() => listUp(app));
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

test("choosing from the list pushes the session once, and Back pops to the list, still mounted", async () => {
  const app = await start();
  await app.back();
  await app.waitUntil(() => listUp(app));
  expect(app.count(sidebar)).toBe(1);
  // Each push builds the session's page (a mount's cost) and each pop only takes it away: the list is never built again,
  // so pops cost the same however many pushes came before and less than the page they drop cost to build.
  const pops: number[] = [];
  const pushes: number[] = [];
  for (let turn = 0; turn < 3; turn++) {
    const before = app.workCounts().mountItems;
    await app.press(turn % 2 ? "Open first" : "Open second");
    await app.waitUntil(() => sessionUp(app));
    // A second choice on the session's page is a data swap: it pushes nothing.
    await app.press(turn % 2 ? "Open second" : "Open first");
    await app.wait(300);
    const pushed = app.workCounts().mountItems;
    pushes.push(pushed - before);
    await app.back();
    await app.waitUntil(() => listUp(app));
    expect(app.count(sidebar)).toBe(1);
    pops.push(app.workCounts().mountItems - pushed);
  }
  expect(pops[2]).toBeLessThanOrEqual(pops[1] + 5);
  expect(pops[2]).toBeLessThan(pushes[2]);
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

test("the sessions button, Mod+B and Escape take turns between the list and the session", async () => {
  const app = await start();
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => listUp(app));
  await app.keyboard.press("escape");
  await app.waitUntil(() => sessionUp(app));
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => listUp(app));
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => sessionUp(app));
});

/** What a size change costs the page on top: layout and the viewport's windowing, a few dozen items; a page built again
 * would cost hundreds (the sidebar's list, the session's page). */
const resizeCost = 60;

test("turning a phone or resizing a narrow window builds no page again, and the cost is the same each time", async () => {
  const app = await start();
  await app.back();
  await app.waitUntil(() => listUp(app));
  // The first turn settles what the first frames left to do (the popped page's last work).
  await app.setViewport(landscape.width, landscape.height);
  await app.setViewport(portrait.width, portrait.height);
  await app.wait(500);
  const costs: number[] = [];
  for (const [width, height] of [landscape, portrait, { width: 420, height: 900 }, portrait, landscape, portrait].map((size) => [size.width, size.height] as const)) {
    const before = app.workCounts().mountItems;
    await app.setViewport(width, height);
    await app.wait(300);
    costs.push(app.workCounts().mountItems - before);
    expect(listUp(app)).toBe(true);
  }
  expect(Math.max(...costs)).toBeLessThanOrEqual(resizeCost);
  expect(app.count(sidebar)).toBe(1);
  // Back on the session, one Back still reaches the list: turning pushed nothing.
  await app.press("Open first");
  await app.waitUntil(() => sessionUp(app));
  await app.setViewport(landscape.width, landscape.height);
  await app.wait(300);
  expect(sessionUp(app)).toBe(true);
  await app.back();
  await app.waitUntil(() => listUp(app));
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});

test("crossing the line puts the sidebar beside the session as the one view, the draft stays, and each crossing costs the same", async () => {
  const app = await start();
  await app.type("label:Prompt", "half a thought");
  const costs: number[] = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    const before = app.workCounts().mountItems;
    await app.setViewport(unfolded.width, unfolded.height);
    await app.waitFor(sidebar);
    // The sidebar is one view in either room, and the stack has one page: no list under the session.
    expect(app.count(sidebar)).toBe(1);
    expect(app.layout(sidebar)?.x ?? Infinity).toBeLessThan(app.layout("id:main-pane")?.x ?? 0);
    await app.setViewport(portrait.width, portrait.height);
    await app.waitUntil(() => sessionUp(app));
    costs.push(app.workCounts().mountItems - before);
  }
  expect(app.value("label:Prompt")).toBe("half a thought");
  // Nothing accumulates: the second and the third crossing cost the same.
  expect(costs[2]).toBeLessThanOrEqual(costs[1] * 1.05);
  // And the line pushed nothing twice: one Back reaches the list.
  await app.back();
  await app.waitUntil(() => listUp(app));
  await expect(app.back()).rejects.toMatchObject({ code: "ERR_NSH_TEST_NO_BACK" });
});
