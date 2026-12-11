// The agents of a reply as a tree. The conversation keeps them to a line each: one closed row for the reply's agents,
// opening to the agents the main agent started, each a finger's target whose press opens its own panel; what an agent
// started is listed there, as the same rows, so a tree is walked panel by panel and never unfolds in the history.
// Deep rows say their level to a screen reader, and sixty agents cost what is open.
import { expect, open, test } from "nsh/test";
import { groupSpoken } from "./agents";

// The preview's reply: ten agents (the delegated task under the plan counts).
const titles = [
  "Plan the migration", "Audit the schema", "Port the queries", "Port the read paths", "Check the indexes", "Explain the slow queries",
  "Warm the plan cache", "Review the tests", "Build and test on Linux", "Lint the docs",
];
const group = `role:button[${groupSpoken(titles, ["running", "done", "running", "running", "running", "running", "failed", "failed", "blocked", "done"])}]`;
const inner = (title: string) => `role:button[Agent ${title}]`;
const panel = "label:Agent panel";
/** In the panel, the row of the one agent it started, or the group of several, opened. */
const within = (title: string) => `${panel} >> ${inner(title)}`;

test("the root row is closed; it opens to the main agent's own, each saying how many are under it", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:The plan is running.");
  expect(app.count(group)).toBe(1);
  expect(app.accessibility(group)?.expanded).toBe(false);
  await app.press(group);
  await app.waitFor(inner("Plan the migration"));
  expect(app.shows(inner("Lint the docs"))).toBe(true);
  // What is under a row is in its panel, never under it here.
  expect(app.shows(inner("Audit the schema"))).toBe(false);
  expect(app.accessibility(inner("Plan the migration"))?.description).toContain("8 under it");
  expect(app.shows(`${inner("Plan the migration")} >> text:8 under it`)).toBe(true);
  await app.press(inner("Plan the migration"));
  await app.waitFor(`${panel} >> text:Plan the migration`);
  expect(app.shows(inner("Audit the schema"))).toBe(false);
});

test("a tree is walked panel by panel, and deep agents say their level", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1400, height: 1100 });
  await app.waitFor("text:The plan is running.");
  await app.press(group);
  await app.press(inner("Plan the migration"));
  await app.press(`${panel} >> role:button[/^\\d+ agents, /]`);
  await app.press(within("Port the queries"));
  for (const title of ["Port the read paths", "Check the indexes", "Explain the slow queries"]) {
    await app.waitFor(within(title));
    await app.press(within(title));
    await app.waitFor(`${panel} >> role:header[${title}]`);
  }
  await app.waitFor(within("Warm the plan cache"));
  expect(app.accessibility(within("Warm the plan cache"))?.description).toContain("level 6");
});

for (const width of [320, 360, 480, 900]) {
  test(`at ${width} pt every row fits, a finger's size`, async () => {
    const app = await open("./agent-tree.preview.tsx", { platform: "android", width, height: 1800 });
    await app.waitFor("text:The plan is running.");
    await app.press(group);
    await app.waitFor(inner("Plan the migration"));
    for (const selector of [group, inner("Plan the migration"), inner("Lint the docs")]) {
      const box = app.layout(selector);
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    // The title keeps room to read beside its circle, its count and the chevron.
    expect(app.layout(`${inner("Plan the migration")} >> text:Plan the migration`)?.width ?? 0).toBeGreaterThan(40);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme}: the group says whether it is open, and each agent what it is doing and where it opens`, async () => {
    const app = await open("./agent-tree.preview.tsx", { platform: "linux", width: 900, height: 1000, colorScheme, reducedMotion: true });
    await app.waitFor("text:The plan is running.");
    // Buttons are what Tab reaches and Enter and Space press; each says its state (a screen reader hears it, and so does a test).
    expect(app.accessibility(group)).toMatchObject({ role: "button", expanded: false });
    await app.press(group);
    await app.waitFor(inner("Plan the migration"));
    expect(app.accessibility(group)?.expanded).toBe(true);
    expect(app.accessibility(inner("Plan the migration"))?.role).toBe("button");
    expect(app.accessibility(inner("Plan the migration"))?.description).toContain("running");
    expect(app.accessibility(inner("Plan the migration"))?.description).toContain("opens in a panel");
    await app.press(group);
    await app.waitFor(inner("Plan the migration"), { state: "gone" });
  });
}

test("an agent's panel names it once, lists what it started as the same rows, and goes back to its parent", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1400, height: 1100 });
  await app.waitFor("text:The plan is running.");
  await app.press(group);
  await app.press(inner("Plan the migration"));
  await app.press(`${panel} >> role:button[/^\\d+ agents, /]`);
  await app.press(within("Port the queries"));
  await app.waitFor(`${panel} >> role:header[Port the queries]`);
  // A one-line prompt is its title: said once.
  expect(app.count(`${panel} >> text:Port the queries`)).toBe(1);
  await app.waitFor(within("Port the read paths"));
  await app.press(`${panel} >> role:button[Open parent]`);
  await app.waitFor(`${panel} >> role:header[Plan the migration]`);
});

test("sixty agents are one closed row; only what is opened is drawn", async () => {
  const app = await open("./agent-tree.preview.tsx", { platform: "macos", width: 1400, height: 1100 });
  await app.press("role:button[Many agents]");
  await app.waitFor("text:Sixty agents are out.");
  const row = "role:button[/^60 agents, /]";
  await app.waitFor(row);
  await app.press(row);
  await app.waitFor(inner("Audit package 1"));
  expect(app.count("role:button[/^Agent Audit package/]")).toBe(6);
  expect(app.shows("role:button[/^Agent Check file/]")).toBe(false);
  expect(app.accessibility(inner("Audit package 2"))?.description).toContain("9 under it");
  await app.press(inner("Audit package 1"));
  await app.press(`${panel} >> role:button[/^9 agents, /]`);
  await app.waitFor(within("Check file 1.1"));
  expect(app.count(`${panel} >> role:button[/^Agent Check file/]`)).toBe(9);
});
