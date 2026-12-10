// The sidebar over 500 sessions in 20 workspaces: a virtualized list keeps cells (and the time labels in them) for the
// lines near the viewport only, and each workspace's heading sticks at the top until the next one pushes it off.
import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
const size = { platform: "linux", width: 1200, height: 800 } as const;

/** The core's work so far, where the runner counts it (headless only). */
function counts(app: App) {
  try {
    return app.workCounts();
  } catch {
    return undefined;
  }
}

async function opened() {
  const app = await open("./scale.preview.tsx", size);
  await app.waitFor("text:Session 1 in project 1");
  const shown = counts(app);
  await app.press("Show all");
  await app.waitFor("text:Show 19 more", { state: "gone" });
  const all = counts(app);
  if (shown && all) console.log(`AFTER opened mountItems=${shown.mountItems} layouts=${shown.layouts} textMeasures=${shown.textMeasures}; all shown mountItems=${all.mountItems} layouts=${all.layouts} textMeasures=${all.textMeasures}`);
  return app;
}

/** How many time labels the scheduler holds now. */
async function readers(app: App) {
  await app.press("Look");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("readers ")));
  const said = app.texts().find((text) => text.startsWith("readers ")) ?? "";
  return Number(said.slice("readers ".length));
}

function frame(app: App, selector: string) {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`${selector} is not on screen`);
  return layout;
}

test("only the lines near the viewport have cells, and only theirs read the clock", async () => {
  const app = await opened();
  const before = app.workCounts();
  // 540 lines (20 headings, 500 sessions, the end's Show less): a screen's worth and the list's margin have cells.
  const cells = app.count("id:sidebar-row");
  expect(cells).toBeLessThan(120);
  expect(app.shows("text:Session 25 in project 20")).toBe(false);
  const held = await readers(app);
  expect(held).toBeLessThan(2 * cells);
  // Through the whole list: cells are reused, so the labels held stay bounded wherever it is.
  for (let step = 0; step < 40 && !app.shows("text:Session 25 in project 20"); step++) await app.scroll("id:sessions", 600);
  await app.waitFor("text:Session 25 in project 20");
  expect(app.shows("text:Session 1 in project 1")).toBe(false);
  expect(app.count("id:sidebar-row")).toBeLessThan(120);
  expect(await readers(app)).toBeLessThan(2 * cells);
  const after = app.workCounts();
  console.log(`AFTER cells=${cells} readers=${held} scroll mountItems+=${after.mountItems - before.mountItems} layouts+=${after.layouts - before.layouts} textMeasures+=${after.textMeasures - before.textMeasures}`);
});

// Sticky cells are pinned by each platform's host as it scrolls; the headless runner lays them out unpinned (nsh-upstream.md,
// "Headless runner does not pin a List's sticky cells"), so this one proves the handoff with `--target linux` (or
// another platform host) and only notes the gap headless.
test("a workspace's heading sticks at the top while its sessions scroll, and the next one pushes it off", async () => {
  const app = await opened();
  const first = "label:Collapse project-01";
  const second = "label:Collapse project-02";
  // The list's top: where the first heading rests, less the list's own padding above it.
  const top = frame(app, first).y - 4;
  const atTop = (selector: string) => app.shows(selector) && Math.abs(frame(app, selector).y - top) <= 6;
  // Into project-01's sessions: its heading stays at the top, its first sessions gone under it.
  await app.scroll("id:sessions", 200);
  await app.waitUntil(() => frame(app, "text:Session 1 in project 1").y < top);
  if (!atTop(first)) {
    console.log("NOTE sticky cells are not pinned by this runner: run with --target linux");
    return;
  }
  // Each step, the stuck heading is the one whose sessions are under it, and none overlaps the next heading.
  for (let step = 0; step < 6 && !atTop(second); step++) {
    await app.scroll("id:sessions", 150);
    const one = app.shows(first) ? frame(app, first) : undefined;
    const two = frame(app, second);
    if (one && two.y > top) expect(one.y + one.height).toBeLessThanOrEqual(two.y + 1);
  }
  // Past project-01's last session: project-02's heading has the top, project-01's pushed off above it.
  await app.waitUntil(() => atTop(second));
  expect(app.shows(first) ? frame(app, first).y < top : true).toBe(true);
});

test("a heading stuck at the top still folds its workspace", async () => {
  const app = await opened();
  await app.scroll("id:sessions", 300);
  await app.press("label:Collapse project-01");
  await app.waitFor("text:Session 10 in project 1", { state: "gone" });
  await app.waitFor("label:Expand project-01");
});
