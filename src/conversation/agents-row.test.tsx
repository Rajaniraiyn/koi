import { expect, open, test } from "nsh/test";
import { groupSpoken } from "./agents";

// The preview's second reply: two subagents and seven delegated tasks, one per state.
const titles = [
  "Read the release notes", "Lint the docs", "Package the Linux build", "Run the integration suite", "Check the signing setup",
  "Clean the build cache", "Benchmark the parser", "Build for arm64", "Notarize the macOS app",
];
const release = `role:button[${groupSpoken(titles, ["running", "done", "queued", "running", "blocked", "blocked", "done", "failed", "unreachable"])}]`;
const earlier = `role:button[${groupSpoken(["Check the changelog", "Build the docs"], ["done", "done"])}]`;
const card = (title: string) => `label:Agents >> role:button[Open ${title}]`;

test("each reply's agents, native and delegated, are one closed row that opens to a card each", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1100, height: 1200 });
  await app.waitFor("text:Seven tasks are out; two need you.");
  expect(app.count(release)).toBe(1);
  expect(app.count(earlier)).toBe(1);
  expect(app.accessibility(release)?.expanded).toBe(false);
  expect(app.shows(card("Run the integration suite"))).toBe(false);
  await app.press(release);
  for (const title of titles) await app.waitFor(card(title));
  expect(app.accessibility(release)?.expanded).toBe(true);
  // The other reply's stays closed.
  expect(app.shows(card("Build the docs"))).toBe(false);
  const said = (title: string, text: string) => app.shows(`${card(title)} >> text:${text}`);
  expect(said("Package the Linux build", "Queued")).toBe(true);
  expect(said("Package the Linux build", "Waiting for studio to take it")).toBe(true);
  expect(said("Run the integration suite", "Running")).toBe(true);
  expect(said("Run the integration suite", "Running the integration suite (42/120)")).toBe(true);
  expect(said("Run the integration suite", "on studio")).toBe(true);
  expect(said("Run the integration suite", "12.4k tokens · $0.31 on studio")).toBe(true);
  expect(said("Check the signing setup", "Blocked")).toBe(true);
  expect(said("Benchmark the parser", "Done")).toBe(true);
  expect(said("Benchmark the parser", "The parser is 12% faster.")).toBe(true);
  expect(said("Build for arm64", "Failed")).toBe(true);
  expect(said("Notarize the macOS app", "Unreachable")).toBe(true);
  expect(said("Notarize the macOS app", "Uploaded the app; waiting for Apple (3/5)")).toBe(true);
  expect(said("Notarize the macOS app", "on atelier")).toBe(true);
  // A subagent of the agent's own names no machine.
  expect(said("Lint the docs", "on studio")).toBe(false);
  // The delegating calls are their cards, save the one that failed; the machine tools stay rows.
  expect(app.count("text:delegate_task")).toBe(1);
  expect(app.shows("text:machines")).toBe(true);
  await app.press(release);
  await app.waitFor(card("Run the integration suite"), { state: "gone" });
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
  await app.press(card("Run the integration suite"));
  const panel = "label:Agent panel";
  await app.waitFor(`${panel} >> text:Running the suite now.`);
  await app.waitFor(`${panel} >> text:cargo test --test integration`);
  expect(app.shows(`${panel} >> text:/^on studio · Linux · /`)).toBe(true);
  // Read-only: no composer of its own.
  expect(app.count("label:Prompt")).toBe(1);
  expect(app.shows(`${panel} >> label:Prompt`)).toBe(false);
  expect(app.shows("text:Shown: parent")).toBe(false);
  await app.press(release);
  await app.waitFor(card("Run the integration suite"), { state: "gone" });
  await app.press(`${panel} >> role:button[Open parent]`);
  await app.waitFor("text:Shown: parent");
  // The reply's agents open again where they were.
  await app.waitFor(card("Run the integration suite"));
});

test("a machine out of reach shows what the run last reported, never a wait", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1400, height: 1200 });
  await app.waitFor("text:Seven tasks are out; two need you.");
  await app.press(release);
  const panel = "label:Agent panel";
  // A machine this device does not list.
  await app.press(card("Notarize the macOS app"));
  await app.waitFor(`${panel} >> text:atelier can't be reached`);
  await app.waitFor(`${panel} >> text:Uploaded the app; waiting for Apple (3/5)`);
  // A task the machine has not taken.
  await app.press(card("Package the Linux build"));
  await app.waitFor(`${panel} >> text:Waiting for studio`);
  // A machine whose link was given up on, while its session shows.
  await app.press(card("Run the integration suite"));
  await app.waitFor(`${panel} >> text:Running the suite now.`);
  await app.press("role:button[Studio offline]");
  await app.waitFor(`${panel} >> text:studio can't be reached`);
  await app.waitFor(`${panel} >> text:Running the integration suite (42/120)`);
  expect(app.shows(`${panel} >> text:Running the suite now.`)).toBe(false);
  // The blocked agents' asks say so too, rather than wait for an answer that cannot go.
  await app.waitFor("label:Check the signing setup on studio asks >> text:studio can't be reached now. It waits there until it can.");
});

for (const [width, narrow] of [[340, true], [360, true], [520, false]] as const) {
  test(`at ${width} pt a card's ${narrow ? "status stacks under its title" : "status shares its title's line"}, every target a finger's`, async () => {
    const app = await open("./agents.preview.tsx", { platform: "android", width, height: 1600 });
    await app.waitFor("text:Seven tasks are out; two need you.");
    const header = app.layout(release);
    expect((header?.x ?? 0) + (header?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(header?.height ?? 0).toBeGreaterThanOrEqual(44);
    await app.press(release);
    for (const title of titles) {
      const at = app.layout(card(title));
      expect(at?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(at?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    const title = app.layout(`${card("Benchmark the parser")} >> text:Benchmark the parser`);
    const status = app.layout(`${card("Benchmark the parser")} >> text:Done`);
    const below = (status?.y ?? 0) >= (title?.y ?? 0) + (title?.height ?? 0) - 1;
    expect(below).toBe(narrow);
  });
}

test("the asks show under the collapsed row, an unreachable agent is in the expanded list, and every title starts at one x", async () => {
  const app = await open("./agents.preview.tsx", { platform: "macos", width: 1100, height: 1400 });
  await app.waitFor("label:Check the signing setup on studio asks >> text:Which signing identity should I use?");
  expect(app.shows(card("Run the integration suite"))).toBe(false);
  await app.press(release);
  await app.waitFor(`${card("Notarize the macOS app")} >> text:Unreachable`);
  const xs = titles.map((title) => app.layout(`${card(title)} >> text:${title}`)?.x);
  expect(new Set(xs).size).toBe(1);
});
