import { expect, open, test } from "nsh/test";

const row = "text:The prompt cache expired 3 hours ago, and this conversation holds 250k tokens. Compact before continuing?";
const compact = "role:button[Compact]";
const notNow = "role:button[Not now]";

for (const [name, options] of [["desktop", { platform: "macos" as const, width: 1100, height: 800 }], ["phone", { platform: "android" as const, width: 360, height: 720 }]] as const) {
  test(`on ${name} an expired cache offers to compact once: Compact asks the host once, Not now puts it off`, async () => {
    const app = await open("./stale-cache.preview.tsx", options);
    await app.waitFor(row);
    for (const target of [compact, notNow]) {
      const layout = app.layout(target);
      if (!layout) throw new Error(`no layout for ${target}`);
      expect(layout.clipped).toBe(false);
      expect(layout.x + layout.width).toBeLessThanOrEqual(options.width);
    }
    await app.press(compact);
    await app.waitFor("text:compacted: 1");
    await app.press(notNow);
    await app.waitFor("text:compacted: 1");
    expect(app.shows(row)).toBe(false);
    // Put off until its cache changes: a next turn writes a new expiry, and an expired one asks again.
    await app.press("text:turns 0");
    await app.waitFor(row);
  });
}

test("the suggestion hides while a turn runs, below the token threshold, with the setting off, and for a harness that cannot compact", async () => {
  const app = await open("./stale-cache.preview.tsx", { platform: "macos" });
  await app.waitFor(row);
  await app.press("text:turn idle");
  await app.waitFor("text:turn running");
  expect(app.shows(row)).toBe(false);
  await app.press("text:turn running");
  await app.waitFor(row);

  await app.press("text:context 250000");
  await app.waitFor("text:context 90000");
  expect(app.shows(row)).toBe(false);
  await app.press("text:context 90000");
  await app.waitFor(row);

  await app.press("text:setting on");
  await app.waitFor("text:setting off");
  expect(app.shows(row)).toBe(false);
  await app.press("text:setting off");
  await app.waitFor(row);

  // A harness that declares no compaction (OpenCode's ACP agent) is offered none, whatever its cache.
  await app.press("text:harness claude-code");
  await app.waitFor("text:harness opencode");
  expect(app.shows(row)).toBe(false);
});
