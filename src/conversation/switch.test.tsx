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

type App = Awaited<ReturnType<typeof open>>;

const clockOf = (app: App) => {
  if (!app.clock) throw new Error("no manual clock");
  return app.clock;
};

/** What a press of `Open name` costs the core: the first commit (the clock paused, so nothing waits on a timer has run) and once the switch has settled. */
async function switched(app: App, name: string, turns: number) {
  const before = app.workCounts();
  await app.press(`Open ${name}`);
  await app.waitFor(`text:/Prompt number ${turns - 1}:/`, { timeout: 60_000 });
  const first = app.workCounts();
  await clockOf(app).runFor(500);
  const after = app.workCounts();
  return {
    firstOps: first.ops - before.ops,
    firstMountItems: first.mountItems - before.mountItems,
    ops: after.ops - before.ops,
    mountItems: after.mountItems - before.mountItems,
    commits: after.commits - before.commits,
  };
}

/** A cold switch (the first session shown), a warm one (another session, the shell built) and a switch back, at `turns` stored turns. */
async function switchCosts(turns: number) {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, clock: {}, storage: { turns: String(turns), delay: "0" } });
  await app.waitFor("Open a", { timeout: 120_000 });
  clockOf(app).pause();
  const cold = await switched(app, "a", turns);
  const warm = await switched(app, "b", turns);
  const back = await switched(app, "a", turns);
  return { cold, warm, back };
}

test("measure: switch cost at 30 and 300 turns, and a switch's first commit does not depend on the turn count", async () => {
  const costs = new Map<number, Awaited<ReturnType<typeof switchCosts>>>();
  for (const turns of [30, 300]) {
    const cost = await switchCosts(turns);
    costs.set(turns, cost);
    console.log(`switchcost ${turns} ${JSON.stringify(cost)}`);
  }
  const small = costs.get(30);
  const big = costs.get(300);
  if (!small || !big) throw new Error("no costs");
  // Ten times the turns, the same first commit: the rest of the turns come once it has settled.
  for (const step of ["warm", "back"] as const) {
    for (const count of ["firstMountItems", "firstOps"] as const) {
      expect(big[step][count]).toBeLessThan(small[step][count] * 1.15 + 50);
    }
  }
}, 300_000);

/** The numbers of the prompts on screen. */
const promptsShown = (app: App) =>
  app.texts().flatMap((text) => (/^Prompt number (\d+):/.exec(text) ? [Number(/\d+/.exec(text)?.[0])] : []));

test("a session comes back where it was left, with what was open", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "300", delay: "0" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 299:/");
  await app.wait(300);
  await app.scroll("id:conversation", -3000);
  await app.wait(400);
  const left = promptsShown(app);
  expect(left.length).toBeGreaterThan(0);
  expect(left).not.toContain(299);
  const first = Math.min(...left);
  await app.press("Open b");
  await app.waitFor("text:/Prompt number 299:/");
  await app.press("Open a");
  await app.wait(400);
  expect(promptsShown(app)).toContain(first);
  expect(promptsShown(app)).not.toContain(299);
}, 120_000);

test("a place older than the pages a chat holds is read back to, and the first commit stays small", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "300", delay: "0" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 299:/");
  await app.wait(300);
  // Up through the pages the store gives, to a prompt well before the chat's own recent window.
  for (let step = 0; step < 40 && Math.min(...promptsShown(app), 299) > 150; step++) {
    await app.scroll("id:conversation", -6000);
    await app.wait(150);
  }
  await app.wait(400);
  const left = Math.min(...promptsShown(app));
  expect(left).toBeLessThan(160);
  await app.press("Open b");
  await app.waitFor("text:/Prompt number 299:/");
  await app.wait(300);
  // Coming back: the chat holds its recent pages only, so the place is read back to and the list opens there, not at the end.
  const before = app.workCounts().mountItems;
  await app.press("Open a");
  await app.waitUntil(() => promptsShown(app).length > 0 && !promptsShown(app).includes(299), { timeout: 10_000 });
  // The first commit draws the turns around the place, not the pages between it and the end.
  expect(app.workCounts().mountItems - before).toBeLessThan(2_500);
  await app.wait(500);
  const shown = promptsShown(app);
  expect(shown).not.toContain(299);
  expect(Math.min(...shown)).toBeLessThanOrEqual(left + 1);
  expect(Math.max(...shown)).toBeGreaterThanOrEqual(left);
}, 180_000);

test("a conversation holds the chat of the session it shows, and no other", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "20", delay: "0" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  const leases = async () => {
    await app.press("Leases");
    return Object.fromEntries((app.texts().find((text) => text.startsWith("leases ")) ?? "").slice("leases ".length).split(" ").filter(Boolean).map((entry) => entry.split(":")));
  };
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 19:/");
  expect(await leases()).toEqual({ a: "1" });
  await app.press("Open b");
  await app.waitFor("text:/Prompt number 19:/");
  expect(await leases()).toEqual({ a: "0", b: "1" });
  await app.press("Close");
  expect(await leases()).toEqual({ a: "0", b: "0" });
}, 120_000);

test("a request waiting in one session is not shown in the next", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "3", delay: "0", pending: "1" } });
  await app.waitFor("Open pending", { timeout: 60_000 });
  await app.press("Open pending");
  await app.waitFor("label:Needs your answer");
  await app.press("Open d");
  await app.waitFor("text:/Prompt number 2:/");
  expect(app.shows("label:Needs your answer")).toBe(false);
  await app.press("Open pending");
  await app.waitFor("label:Needs your answer");
}, 120_000);

test("a prompt typed as another session shows is kept for the session it was typed in", async () => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns: "5", delay: "0" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 4:/");
  await app.type("label:Prompt", "only for a");
  await app.press("Open b");
  await app.press("Open c");
  await app.waitFor("text:/Prompt number 4:/");
  expect(app.shows("only for a")).toBe(false);
  await app.press("Open a");
  await app.waitFor("only for a");
}, 120_000);

const opened = async (turns = "5") => {
  const app = await open("./switch.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { turns, delay: "0" } });
  await app.waitFor("Open a", { timeout: 60_000 });
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 4:/");
  return app;
};

test("undo never brings back another session's text, and the caret comes back where it was left", async () => {
  const app = await opened();
  await app.type("label:Prompt", "alpha beta");
  // The caret goes in front of "beta".
  for (let step = 0; step < 4; step++) await app.keyboard.press("left");
  await app.press("Open b");
  await app.waitFor("text:/Prompt number 4:/");
  expect(app.value("label:Prompt")).toBe("");
  await app.type("label:Prompt", "gamma");
  // Every undo b has is its own typing: nothing of a's text is behind it.
  for (let step = 0; step < 4; step++) await app.keyboard.press("mod+z");
  expect(app.value("label:Prompt")).not.toContain("alpha");
  expect(app.value("label:Prompt")).not.toContain("beta");
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 4:/");
  expect(app.value("label:Prompt")).toBe("alpha beta");
  // Typed at the caret it kept, not at the end.
  await app.keyboard.press("x");
  await app.waitUntil(() => app.value("label:Prompt") === "alpha xbeta");
  // Undo in a takes back a's typing; b's text is nowhere in its history.
  await app.keyboard.press("mod+z");
  await app.keyboard.press("mod+z");
  expect(app.value("label:Prompt")).not.toContain("gamma");
}, 120_000);

test("dictation stays with the session it started in: a switch stops it, and its words are that session's draft", async () => {
  const app = await opened();
  await app.type("label:Prompt", "Please");
  await app.press("role:button[Dictate]");
  await app.fake("nsh-extra/speech", "hear", ["fix the build"]);
  await app.waitFor("text:Please fix the build");
  expect(app.shows("role:button[Stop dictating]")).toBe(true);
  await app.press("Open b");
  await app.waitFor("text:/Prompt number 4:/");
  // b does not listen, and nothing said is in its draft.
  expect(app.shows("role:button[Stop dictating]")).toBe(false);
  expect(app.shows("role:button[Dictate]")).toBe(true);
  expect(app.value("label:Prompt")).toBe("");
  // The recognizer was stopped with the switch: nothing is left to hear.
  let heard = true;
  await app.fake("nsh-extra/speech", "hear", ["into b"]).catch(() => (heard = false));
  expect(heard).toBe(false);
  await app.wait(100);
  expect(app.value("label:Prompt")).toBe("");
  await app.type("label:Prompt", "own words");
  await app.press("Open a");
  await app.waitFor("text:/Prompt number 4:/");
  expect(app.value("label:Prompt")).toBe("Please fix the build");
  expect(app.shows("role:button[Stop dictating]")).toBe(false);
  await app.press("Open b");
  await app.waitFor("own words");
}, 120_000);
