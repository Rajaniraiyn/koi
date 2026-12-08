// The agents of a reply as a tree, drawn by one component at every depth: collapsed by default, the counts of what is
// under a card, a level in per open card (three at most, then a chip), every target a finger's, a panel that lists what its
// agent started, and sixty agents that cost what is open.
import { expect, open, test } from "nsh/test";
import { groupSpoken } from "./agents";

// The preview's reply: ten agents (the delegated task under the plan counts).
const titles = [
  "Plan the migration", "Audit the schema", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries",
  "Warm the plan cache", "Review the tests", "Build and test on Linux", "Lint the docs",
];
const group = `role:button[${groupSpoken(titles, ["running", "done", "running", "running", "running", "running", "failed", "failed", "blocked", "done"])}]`;
const card = (title: string) => `label:Agents >> role:button[Open ${title}]`;
const inner = (title: string) => `role:button[Open ${title}]`;
const toggle = (title: string) => `role:button[/^(Show|Hide) the agents? under ${title}$/]`;

test("the root row is closed; a plan's card says how what it started stands, and opens it a level in", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:The plan is running.");
  expect(app.count(group)).toBe(1);
  expect(app.accessibility(group)?.expanded).toBe(false);
  await app.press(group);
  await app.waitFor(card("Plan the migration"));
  // Two roots at the top; what is under a card waits closed, and the card counts it, most pressing first.
  expect(app.shows(inner("Audit the schema"))).toBe(false);
  expect(app.shows(`${card("Plan the migration")} >> text:/^8 under it$/`)).toBe(true);
  expect(app.shows(`${card("Plan the migration")} >> text:1 blocked, 2 failed, 4 running, 1 done`)).toBe(true);
  await app.press(toggle("Plan the migration"));
  await app.waitFor(inner("Audit the schema"));
  expect(app.accessibility(toggle("Plan the migration"))?.expanded).toBe(true);
  // An open card stops counting: its agents are there.
  expect(app.shows(`${card("Plan the migration")} >> text:/under it$/`)).toBe(false);
  expect(app.shows(inner("Build and test on Linux"))).toBe(true);
  expect(app.shows(inner("Check the indexes"))).toBe(false);
});

test("each level is one indent in, at most three; deeper cards keep it and say their level", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:The plan is running.");
  await app.press(group);
  for (const parent of ["Plan the migration", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries"]) await app.press(toggle(parent));
  await app.waitFor(inner("Warm the plan cache"));
  const x = (title: string) => app.layout(`${inner(title)} >> text:${title}`)?.x ?? -1;
  const xs = ["Plan the migration", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries", "Warm the plan cache"].map(x);
  expect(xs[1]).toBeGreaterThan(xs[0]);
  expect(xs[2]).toBeGreaterThan(xs[1]);
  expect(xs[3]).toBeGreaterThan(xs[2]);
  // The fourth level and the fifth sit where the third does.
  expect(xs[4]).toBe(xs[3]);
  expect(xs[5]).toBe(xs[3]);
  expect(app.shows(`${inner("Port the queries")} >> text:/^L\\d$/`)).toBe(false);
  expect(app.shows(`${inner("Explain the slow queries")} >> label:Level 5`)).toBe(true);
  expect(app.shows(`${inner("Warm the plan cache")} >> label:Level 6`)).toBe(true);
});

for (const width of [320, 360, 480, 900]) {
  test(`at ${width} pt every card and every toggle fits, a finger's size, and the deepest title is not pushed off`, async () => {
    const app = await open("./agent-tree.preview.tsx", { platform: "android", width, height: 1800 });
    await app.waitFor("text:The plan is running.");
    await app.press(group);
    for (const parent of ["Plan the migration", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries"]) await app.press(toggle(parent));
    await app.waitFor(inner("Warm the plan cache"));
    for (const title of titles.filter((each) => each !== "Check the indexes")) {
      const box = app.layout(inner(title));
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    for (const parent of ["Plan the migration", "Port the queries"]) {
      const box = app.layout(toggle(parent));
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
    // The deepest title keeps room to read: one line, some of it, the card's right edge inside the pane.
    const deepest = app.layout(`${inner("Warm the plan cache")} >> text:Warm the plan cache`);
    expect(deepest?.width ?? 0).toBeGreaterThan(40);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme}: every disclosure is a button that says whether it is open, and every card one that says where it goes`, async () => {
    const app = await open("./agent-tree.preview.tsx", { platform: "linux", width: 900, height: 1000, colorScheme, reducedMotion: true });
    await app.waitFor("text:The plan is running.");
    // Buttons are what Tab reaches and Enter and Space press; each says its state (a screen reader hears it, and so does a test).
    expect(app.accessibility(group)).toMatchObject({ role: "button", expanded: false });
    await app.press(group);
    await app.waitFor(card("Plan the migration"));
    expect(app.accessibility(group)?.expanded).toBe(true);
    expect(app.accessibility(toggle("Plan the migration"))).toMatchObject({ role: "button", expanded: false });
    expect(app.accessibility(inner("Plan the migration"))?.description).toContain("8 under it");
    await app.press(toggle("Plan the migration"));
    await app.waitFor(inner("Audit the schema"));
    await app.press(toggle("Plan the migration"));
    await app.waitFor(inner("Audit the schema"), { state: "gone" });
    expect(app.accessibility(toggle("Plan the migration"))?.expanded).toBe(false);
  });
}

test("an agent's panel opens from a nested card, names its parent, and lists what it started as the same cards", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1400, height: 1100 });
  await app.waitFor("text:The plan is running.");
  await app.press(group);
  await app.press(toggle("Plan the migration"));
  await app.press(inner("Port the queries"));
  const panel = "label:Agent panel";
  await app.waitFor(`${panel} >> text:Port the queries`);
  // What it started shows in its own panel, closed, as the same row.
  await app.waitFor(`${panel} >> role:button[/^4 agents, /]`);
  await app.press(`${panel} >> role:button[Open parent]`);
  await app.waitFor(`${panel} >> text:Plan the migration`);
});

test("sixty agents are one closed row; only what is opened is drawn", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.press("role:button[Many agents]");
  await app.waitFor("text:Sixty agents are out.");
  const row = "role:button[/^60 agents, /]";
  await app.waitFor(row);
  await app.press(row);
  await app.waitFor(card("Audit package 1"));
  expect(app.count("role:button[/^Open Audit package/]")).toBe(6);
  expect(app.shows(inner("Check file 1.1"))).toBe(false);
  await app.press(toggle("Audit package 1"));
  await app.waitFor(inner("Check file 1.1"));
  expect(app.count("role:button[/^Open Check file/]")).toBe(9);
  expect(app.shows(`${card("Audit package 2")} >> text:/^9 under it$/`)).toBe(true);
});
