import { expect, open, test } from "nsh/test";

const platforms = [{ platform: "macos", width: 1100, height: 900 }, { platform: "android", width: 400, height: 800 }] as const;

for (const view of platforms) {
  test(`measure ${view.platform}: opening and switching big sessions`, async () => {
    const app = await open("./switch.preview.tsx", { ...view, reducedMotion: true, storage: { turns: "2000", delay: "0" } });
    await app.waitFor("Open a", { timeout: 120_000 });
    const times: Record<string, number> = {};
    let blank = 0;
    const open_ = async (name: string, last: number) => {
      const at = Date.now();
      await app.press(`Open ${name}`);
      // A session with messages must never show the new-session layout while it loads.
      if (app.shows("What should we work on?")) blank++;
      await app.waitFor(`text:/Prompt number ${last}:/`, { timeout: 60_000 });
      return Date.now() - at;
    };
    times.firstOpen = await open_("a", 1999);
    times.switchB = await open_("b", 1999);
    times.switchAWarm = await open_("a", 1999);
    times.switchBWarm = await open_("b", 1999);
    console.log(`switch ${view.platform} ${JSON.stringify(times)} blankFrames=${blank} marks=${app.storage().marks}`);
    expect(blank).toBe(0);
  }, 600_000);
}

test("a session with messages never shows the new-session layout while its page loads", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "60", delay: "300" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  await app.press("Open a");
  expect(app.shows("What should we work on?")).toBe(false);
  await app.waitFor("text:/Prompt number 59:/", { timeout: 30_000 });
  expect(app.shows("What should we work on?")).toBe(false);
}, 120_000);

test("the composer's draft belongs to its session and survives switching", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "20", delay: "0" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 19:/");
  await app.type("label:Prompt", "half a thought in a");
  await app.press("Open b");
  await app.waitFor("text:/Prompt number 19:/");
  expect(app.shows("half a thought in a")).toBe(false);
  await app.type("label:Prompt", "something for b");
  await app.press("Open a");
  await app.waitFor("half a thought in a");
  expect(app.shows("something for b")).toBe(false);
  await app.press("Open b");
  await app.waitFor("something for b");
}, 120_000);

test("measure: how many turns a switch mounts", async () => {
  for (const view of platforms) {
    for (const turns of ["1", "3", "300"]) {
      const app = await open("./switch.preview.tsx", { ...view, reducedMotion: true, storage: { turns, delay: "0" } });
      await app.waitFor("Open a", { timeout: 60_000 });
      const before = app.workCounts();
      await app.press("Open a");
      await app.waitFor(`text:/Prompt number ${Number(turns) - 1}:/`);
      const after = app.workCounts();
      console.log(`mounted ${view.platform} stored=${turns} ${JSON.stringify({ turns: app.count("text:/^Prompt number/"), mountItems: after.mountItems - before.mountItems, layouts: after.layouts - before.layouts, textMeasures: after.textMeasures - before.textMeasures })}`);
    }
  }
}, 240_000);

test(`measure: mounts of a cold and a warm switch`, async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "300", delay: "0"} });
  await app.waitFor("Open a", { timeout: 60_000 });
  for (const name of ["a", "b", "a"]) {
    const before = app.workCounts();
    await app.press(`Open ${name}`);
    await app.waitFor("text:/Prompt number 299:/");
    const first = app.workCounts();
    await app.wait(300);
    const after = app.workCounts();
    console.log(`step ${name} ${JSON.stringify({ firstFrameMountItems: first.mountItems - before.mountItems, firstFrameLayouts: first.layouts - before.layouts, settledMountItems: after.mountItems - before.mountItems })}`);
  }
}, 120_000);

// The workload that costs most: 15 calls a turn (some of 100 KB), edits, a three-level agent tree with calls of its own, wakes, a
// last turn waiting on an approval and a question.
for (const view of platforms) test(`measure ${view.platform}: switching busy sessions (many calls, big outputs, nested agents)`, async () => {
  const app = await open("./switch.preview.tsx", { ...view, reducedMotion: true, storage: { turns: "300", kind: "busy", delay: "0" } });
  await app.waitFor("Open a", { timeout: 300_000 });
  const times: Record<string, unknown> = {};
  for (const name of ["a", "b", "a"]) {
    const before = app.workCounts();
    const at = Date.now();
    await app.press(`Open ${name}`);
    await app.waitFor("text:/Fix the failing checks, round 299/", { timeout: 120_000 });
    const after = app.workCounts();
    times[`${name}${Object.keys(times).length}`] = { ms: Date.now() - at, mountItems: after.mountItems - before.mountItems, layouts: after.layouts - before.layouts, turns: app.count("text:/^Fix the failing checks/") };
  }
  console.log(`busy ${view.platform} ${JSON.stringify(times)}`);
}, 900_000);

test("measure: what one busy turn mounts", async () => {
  const counts: number[] = [];
  for (const turns of ["1", "2", "3"]) {
    const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 1400, reducedMotion: true, storage: { turns, kind: "busy", delay: "0" } });
    await app.waitFor("Open a", { timeout: 60_000 });
    const before = app.workCounts();
    await app.press("Open a");
    await app.waitFor(`text:/Fix the failing checks, round ${Number(turns) - 1}/`);
    const after = app.workCounts();
    counts.push(after.mountItems - before.mountItems);
    console.log(`busyturns ${turns} ${JSON.stringify({ mountItems: after.mountItems - before.mountItems, layouts: after.layouts - before.layouts })}`);
  }
  // A turn of 15 calls, three levels of agents and big outputs costs its summary rows, not its calls: it was 850 items a turn.
  expect((counts[2] - counts[0]) / 2).toBeLessThan(450);
}, 240_000);
