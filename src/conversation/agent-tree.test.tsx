// The agents of a reply as a tree, drawn as one row at every depth (`row.tsx`): closed by default, what is under a row
// said to a screen reader, a level in per open row on the steps' hairline (three at most, deeper rows say their level),
// every row a finger's target, a panel that lists what its agent started, and sixty agents that cost what is open.
import { expect, open, test } from "nsh/test";
import { groupSpoken } from "./agents";

// The preview's reply: ten agents (the delegated task under the plan counts).
const titles = [
  "Plan the migration", "Audit the schema", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries",
  "Warm the plan cache", "Review the tests", "Build and test on Linux", "Lint the docs",
];
const group = `role:button[${groupSpoken(titles, ["running", "done", "running", "running", "running", "running", "failed", "failed", "blocked", "done"])}]`;
const inner = (title: string) => `role:button[Agent ${title}]`;

test("the root row is closed; a row says how many are under it, and opens them a level in", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:The plan is running.");
  expect(app.count(group)).toBe(1);
  expect(app.accessibility(group)?.expanded).toBe(false);
  await app.press(group);
  await app.waitFor(inner("Plan the migration"));
  // Two roots at the top; what is under a row waits closed, and the row tells a screen reader how many.
  expect(app.shows(inner("Audit the schema"))).toBe(false);
  expect(app.accessibility(inner("Plan the migration"))?.description).toContain("8 under it");
  await app.press(inner("Plan the migration"));
  await app.waitFor(inner("Audit the schema"));
  expect(app.accessibility(inner("Plan the migration"))?.expanded).toBe(true);
  expect(app.shows(inner("Build and test on Linux"))).toBe(true);
  expect(app.shows(inner("Check the indexes"))).toBe(false);
});

test("each level is one indent in, at most three; deeper rows keep it and say their level", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:The plan is running.");
  await app.press(group);
  for (const parent of ["Plan the migration", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries"]) await app.press(inner(parent));
  await app.waitFor(inner("Warm the plan cache"));
  const x = (title: string) => app.layout(`${inner(title)} >> text:${title}`)?.x ?? -1;
  const xs = ["Plan the migration", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries", "Warm the plan cache"].map(x);
  expect(xs[1]).toBeGreaterThan(xs[0]);
  expect(xs[2]).toBeGreaterThan(xs[1]);
  expect(xs[3]).toBeGreaterThan(xs[2]);
  // The fourth level and the fifth sit where the third does.
  expect(xs[4]).toBe(xs[3]);
  expect(xs[5]).toBe(xs[3]);
  expect(app.accessibility(inner("Port the queries"))?.description).not.toContain("level");
  expect(app.accessibility(inner("Explain the slow queries"))?.description).toContain("level 5");
  expect(app.accessibility(inner("Warm the plan cache"))?.description).toContain("level 6");
});

for (const width of [320, 360, 480, 900]) {
  test(`at ${width} pt every row fits, a finger's size, and the deepest title is not pushed off`, async () => {
    const app = await open("./agent-tree.preview.tsx", { platform: "android", width, height: 1800 });
    await app.waitFor("text:The plan is running.");
    await app.press(group);
    for (const parent of ["Plan the migration", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries"]) await app.press(inner(parent));
    await app.waitFor(inner("Warm the plan cache"));
    for (const title of titles) {
      const box = app.layout(inner(title));
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    // The deepest title keeps room to read: one line, some of it, the row's right edge inside the pane.
    const deepest = app.layout(`${inner("Warm the plan cache")} >> text:Warm the plan cache`);
    expect(deepest?.width ?? 0).toBeGreaterThan(40);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme}: every agent is a button that says whether it is open, and what it is doing`, async () => {
    const app = await open("./agent-tree.preview.tsx", { platform: "linux", width: 900, height: 1000, colorScheme, reducedMotion: true });
    await app.waitFor("text:The plan is running.");
    // Buttons are what Tab reaches and Enter and Space press; each says its state (a screen reader hears it, and so does a test).
    expect(app.accessibility(group)).toMatchObject({ role: "button", expanded: false });
    await app.press(group);
    await app.waitFor(inner("Plan the migration"));
    expect(app.accessibility(group)?.expanded).toBe(true);
    expect(app.accessibility(inner("Plan the migration"))).toMatchObject({ role: "button", expanded: false });
    expect(app.accessibility(inner("Plan the migration"))?.description).toContain("running");
    await app.press(inner("Plan the migration"));
    await app.waitFor(inner("Audit the schema"));
    await app.press(inner("Plan the migration"));
    await app.waitFor(inner("Audit the schema"), { state: "gone" });
    expect(app.accessibility(inner("Plan the migration"))?.expanded).toBe(false);
  });
}

test("an agent's panel opens from a nested row's line, names its parent, and lists what it started as the same rows", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1400, height: 1100 });
  await app.waitFor("text:The plan is running.");
  await app.press(group);
  await app.press(inner("Plan the migration"));
  await app.press(inner("Port the queries"));
  await app.press("role:link[Open Port the queries in panel]");
  const panel = "label:Agent panel";
  await app.waitFor(`${panel} >> text:Port the queries`);
  // What it started shows in its own panel, as the same row.
  await app.waitFor(`${panel} >> role:button[Agent Port the read paths]`);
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
  await app.waitFor(inner("Audit package 1"));
  expect(app.count("role:button[/^Agent Audit package/]")).toBe(6);
  expect(app.shows(inner("Check file 1.1"))).toBe(false);
  await app.press(inner("Audit package 1"));
  await app.waitFor(inner("Check file 1.1"));
  expect(app.count("role:button[/^Agent Check file/]")).toBe(9);
  expect(app.accessibility(inner("Audit package 2"))?.description).toContain("9 under it");
});
