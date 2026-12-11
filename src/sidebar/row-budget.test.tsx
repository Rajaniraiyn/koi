// What a sidebar row costs (docs/architecture/rendering.md, Stage 7): a session's cell is a few mount items, a title or
// a state that changes touches a few ops, and neither depends on how many sessions are listed (the list is virtualized
// and a row reads its session by id). Measured on the sidebar of `scale.preview.tsx`, headless.
import { expect, open, test } from "nsh/test";

const size = { platform: "linux", width: 1200, height: 800 } as const;
type App = Awaited<ReturnType<typeof open>>;

/** The sidebar over `sessions` sessions in `workspaces` workspaces. */
async function sidebar(sessions: number, workspaces = 20, height: number = size.height) {
  const app = await open("./scale.preview.tsx", { ...size, height, storage: { sessions: String(sessions), workspaces: String(workspaces) } });
  await app.waitFor("text:Session 1 in project 1");
  return app;
}

/** Ops and mount items one step costs. */
async function cost(app: App, step: () => Promise<void>) {
  const before = app.workCounts();
  await step();
  const after = app.workCounts();
  return { ops: after.ops - before.ops, items: after.mountItems - before.mountItems };
}

const budget = {
  /** Mount items of one session's cell (was 95): its row, mark, title and age. Each is a view, a button or a text the
   * platform draws; a bare row is 31, and the handlers and states on it a few more. */
  perCell: 36,
  /** Mount items at open, 59 cells and the window around them (was 5,644). */
  atOpen: 2_400,
  /** Mount items of the working mark, drawn only on a working row (was 21 with a view and a motion's channels). */
  spinner: 8,
  /** Ops of a title or a state that changes (was 34). */
  perChange: 4,
};

test("a session's cell is a few mount items, at open and in the lines a long list adds", async () => {
  const seen: number[] = [];
  for (const sessions of [200, 5000]) {
    const app = await sidebar(sessions);
    const cells = app.count("id:sidebar-row");
    expect(cells).toBeGreaterThan(50);
    const at = app.workCounts().mountItems;
    console.log(`AFTER open sessions=${sessions} cells=${cells} mountItems=${at} (${(at / cells).toFixed(1)} a cell)`);
    expect(at).toBeLessThanOrEqual(budget.atOpen);
    seen.push(at);
  }
  // The list is virtualized and a row reads its session by id: 25 times the sessions cost the same.
  expect(seen[1]).toBe(seen[0]);
});

test("one more session cell costs its row alone", async () => {
  // One workspace showing all its sessions: the taller the window, the more session cells, and nothing else changes.
  const counts: { cells: number; items: number }[] = [];
  for (const height of [400, 800]) {
    const app = await sidebar(200, 1, height);
    await app.press("Show all");
    await app.waitFor("text:Show 194 more", { state: "gone" });
    counts.push({ cells: app.count("id:sidebar-row"), items: app.workCounts().mountItems });
  }
  const [small, tall] = counts;
  const each = (tall.items - small.items) / (tall.cells - small.cells);
  console.log(`AFTER cell mountItems=${each.toFixed(1)} (cells ${small.cells} -> ${tall.cells})`);
  expect(each).toBeLessThanOrEqual(budget.perCell);
});

test("a title that changes costs a few ops, the same at 200 and at 5,000 sessions", async () => {
  const ops: number[] = [];
  for (const sessions of [200, 5000]) {
    const app = await sidebar(sessions);
    const change = await cost(app, async () => {
      await app.press("Rename");
      await app.waitFor("text:Renamed session");
    });
    console.log(`AFTER title sessions=${sessions} ops=${change.ops} mountItems=${change.items}`);
    expect(change.ops).toBeLessThanOrEqual(budget.perChange);
    ops.push(change.ops);
  }
  expect(ops[1]).toBe(ops[0]);
});

test("a working session's spinner is one icon, not a view with a motion around it", async () => {
  const app = await sidebar(200);
  const change = await cost(app, async () => {
    await app.press("Work");
    await app.waitFor("label:Working");
  });
  console.log(`AFTER working ops=${change.ops} mountItems=${change.items}`);
  // The icon is 5 items and its turn is one more; the view and the ten animated channels a motion binds were 21 in all.
  expect(change.items).toBeLessThanOrEqual(budget.spinner);
});

test("a session whose turn fails shows its mark for a few ops, and every row reads the clock once", async () => {
  const app = await sidebar(200);
  const change = await cost(app, async () => {
    await app.press("Fail");
    await app.waitFor("label:Failed");
  });
  console.log(`AFTER state ops=${change.ops} mountItems=${change.items}`);
  // The mark is an icon in the row (6 items drawn once); the ops are the row's, not the list's.
  expect(change.ops).toBeLessThanOrEqual(2 * budget.perChange + 4);
  const sessions = app.texts().filter((text) => text.startsWith("Session ")).length;
  await app.press("Look");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("readers ")));
  const readers = Number((app.texts().find((text) => text.startsWith("readers ")) ?? "").slice("readers ".length));
  expect(readers).toBeLessThanOrEqual(sessions);
});
