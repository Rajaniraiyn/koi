import { expect, open, test } from "nsh/test";
import { groupSpoken } from "./agents";

// The preview's second reply: two subagents and seven delegated tasks, one per state.
const titles = [
  "Read the release notes", "Lint the docs", "Package the Linux build", "Run the integration suite", "Check the signing setup",
  "Clean the build cache", "Benchmark the parser", "Build for arm64", "Notarize the macOS app",
];
const release = `role:button[${groupSpoken(titles, ["running", "done", "queued", "running", "blocked", "blocked", "done", "failed", "unreachable"])}]`;
const earlier = `role:button[${groupSpoken(["Check the changelog", "Build the docs"], ["done", "done"])}]`;
const row = (title: string) => `role:button[Agent ${title}]`;
const link = (title: string) => `role:link[Open ${title} in panel]`;

test("each reply's agents, native and delegated, are one closed row that opens to a row each, each opening inline", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1100, height: 1400 });
  await app.waitFor("text:Seven tasks are out; two need you.");
  expect(app.count(release)).toBe(1);
  expect(app.count(earlier)).toBe(1);
  expect(app.accessibility(release)?.expanded).toBe(false);
  expect(app.shows(row("Run the integration suite"))).toBe(false);
  await app.press(release);
  for (const title of titles) await app.waitFor(row(title));
  expect(app.accessibility(release)?.expanded).toBe(true);
  // The other reply's stays closed.
  expect(app.shows(row("Build the docs"))).toBe(false);
  // Beside each title: a word only when it is neither running nor done, where it runs, its time.
  const says = (title: string, text: string) => app.shows(`${row(title)} >> text:${text}`);
  expect(says("Package the Linux build", "/^Queued · on studio/")).toBe(true);
  expect(says("Run the integration suite", "/^on studio · /")).toBe(true);
  expect(says("Check the signing setup", "/^Blocked · on studio/")).toBe(true);
  expect(says("Benchmark the parser", "/^on studio · /")).toBe(true);
  expect(says("Build for arm64", "/^Failed · on studio/")).toBe(true);
  expect(says("Notarize the macOS app", "/^Unreachable · on atelier/")).toBe(true);
  // A subagent of the agent's own names no machine.
  expect(says("Lint the docs", "/on studio/")).toBe(false);
  // Open, a row says what its agent says now, and what it used.
  await app.press(row("Run the integration suite"));
  await app.waitFor("text:Running the integration suite (42/120)");
  await app.waitFor("text:12.4k tokens · $0.31 on studio");
  await app.press(row("Benchmark the parser"));
  await app.waitFor("text:The parser is 12% faster.");
  await app.press(row("Package the Linux build"));
  await app.waitFor("text:Waiting for studio to take it");
  // The delegating calls are their rows, save the one that failed; the machine tools stay rows.
  expect(app.count("text:delegate_task")).toBe(1);
  expect(app.shows("text:machines")).toBe(true);
  await app.press(release);
  await app.waitFor(row("Run the integration suite"), { state: "gone" });
});

test("what a delegated agent asks shows under the row closed, and is answered on its machine", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1100, height: 1400 });
  const question = "label:Check the signing setup on studio asks";
  const approval = "label:Clean the build cache on studio needs your approval";
  await app.waitFor(`${question} >> text:Which signing identity should I use?`);
  await app.waitFor(`${approval} >> text:rm -rf target/cache`);
  await app.press(`${question} >> label:Developer ID`);
  await app.press(`${question} >> role:button[Send]`);
  await app.waitFor(`label:Calls >> text:answered s-ask q-sign {"answers":{"identity":"Developer ID"}}`);
  await app.press(`${approval} >> role:button[Allow]`);
  await app.waitFor("label:Calls >> text:approved s-approve ask-clean allow");
});

test("a delegated card opens its session read-only, and Open parent goes back to the reply", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1400, height: 1200 });
  await app.waitFor("text:Seven tasks are out; two need you.");
  await app.press(release);
  await app.press(row("Run the integration suite"));
  await app.press(link("Run the integration suite"));
  const panel = "label:Agent panel";
  await app.waitFor(`${panel} >> text:Running the suite now.`);
  await app.waitFor(`${panel} >> text:cargo test --test integration`);
  expect(app.shows(`${panel} >> text:/^on studio · Linux · /`)).toBe(true);
  // Read-only: no composer of its own.
  expect(app.count("label:Prompt")).toBe(1);
  expect(app.shows(`${panel} >> label:Prompt`)).toBe(false);
  expect(app.shows("text:Shown: parent")).toBe(false);
  await app.press(release);
  await app.waitFor(row("Run the integration suite"), { state: "gone" });
  await app.press(`${panel} >> role:button[Open parent]`);
  await app.waitFor("text:Shown: parent");
  // The reply's agents open again where they were.
  await app.waitFor(row("Run the integration suite"));
});

test("a machine out of reach shows what the run last reported, never a wait", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1400, height: 1200 });
  await app.waitFor("text:Seven tasks are out; two need you.");
  await app.press(release);
  const panel = "label:Agent panel";
  // A machine this device does not list.
  for (const title of ["Notarize the macOS app", "Package the Linux build", "Run the integration suite"]) await app.press(row(title));
  await app.press(link("Notarize the macOS app"));
  await app.waitFor(`${panel} >> text:atelier can't be reached`);
  await app.waitFor(`${panel} >> text:Uploaded the app; waiting for Apple (3/5)`);
  // A task the machine has not taken.
  await app.press(link("Package the Linux build"));
  await app.waitFor(`${panel} >> text:Waiting for studio`);
  // A machine whose link was given up on, while its session shows.
  await app.press(link("Run the integration suite"));
  await app.waitFor(`${panel} >> text:Running the suite now.`);
  await app.press("role:button[Studio offline]");
  await app.waitFor(`${panel} >> text:studio can't be reached`);
  await app.waitFor(`${panel} >> text:Running the integration suite (42/120)`);
  expect(app.shows(`${panel} >> text:Running the suite now.`)).toBe(false);
  // The blocked agents' asks say so too, rather than wait for an answer that cannot go.
  await app.waitFor("label:Check the signing setup on studio asks >> text:studio can't be reached now. It waits there until it can.");
});

for (const width of [340, 360, 520]) {
  test(`at ${width} pt every agent's row stays one line inside the pane, a finger's target`, async () => {
    const app = await open("./agents.preview.tsx", { platform: "android", width, height: 1600 });
    await app.waitFor("text:Seven tasks are out; two need you.");
    const header = app.layout(release);
    expect((header?.x ?? 0) + (header?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(header?.height ?? 0).toBeGreaterThanOrEqual(44);
    await app.press(release);
    for (const title of titles) {
      const at = app.layout(row(title));
      expect(at?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(at?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    // The status shares its title's line, at every width.
    const title = app.layout(`${row("Benchmark the parser")} >> text:Benchmark the parser`);
    const status = app.layout(`${row("Benchmark the parser")} >> text:/^on studio/`);
    expect(Math.abs((status?.y ?? 0) + (status?.height ?? 0) / 2 - ((title?.y ?? 0) + (title?.height ?? 0) / 2))).toBeLessThanOrEqual(2);
  });
}

test("the asks show under the collapsed row, an unreachable agent is in the expanded list, and every title starts at one x", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1100, height: 1400 });
  await app.waitFor("label:Check the signing setup on studio asks >> text:Which signing identity should I use?");
  expect(app.shows(row("Run the integration suite"))).toBe(false);
  await app.press(release);
  await app.waitFor(`${row("Notarize the macOS app")} >> text:/^Unreachable/`);
  const xs = titles.map((title) => app.layout(`${row(title)} >> text:${title}`)?.x);
  expect(new Set(xs).size).toBe(1);
});
