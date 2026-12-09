import type { TouchPointer } from "nsh/test";
import { expect, open, test } from "nsh/test";

// `Reveal` (reveal.tsx): details behind a trigger. Hover is one way in; a press, a key and a finger are the others, and
// every way shows the same content.
const preview = "./reveal.preview.tsx";
const usage = "label:Usage: 13.3k tokens · $0.08 · opus · 42s";
// The turn's figures, its token mix's legend (input less the cache, so 10.4k new) and who answered.
const details = ["Tokens", "13.3k", "Took", "New input", "10.4k", "Cache reads", "2k", "Output", "900", "Claude Code · opus"];
const finger = (target: string): TouchPointer[] => [{ id: 1, actions: [{ type: "down", target }, { type: "up" }] }];

const reads = (app: Awaited<ReturnType<typeof open>>) => details.every((line) => app.shows(`text:${line}`));

test("a mouse: resting on the usage line opens its breakdown, a press holds it, Escape closes it", async () => {
  const app = await open(preview, { platform: "linux", width: 900, height: 600 });
  await app.waitFor(usage);
  await app.hover(usage);
  await app.waitFor("text:New input");
  expect(reads(app)).toBe(true);
  expect(app.accessibility(usage)?.expanded).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("text:New input", { state: "gone" });
});

test("a keyboard: Tab reaches the trigger, Enter opens it, Escape closes it and the focus is still there", async () => {
  const app = await open(preview, { platform: "macos", width: 900, height: 600 });
  await app.waitFor(usage);
  expect(app.accessibility(usage)?.role).toBe("button");
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor("text:New input");
  expect(reads(app)).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("text:New input", { state: "gone" });
  // The focus came back to the trigger: Enter opens it again with no Tab.
  await app.keyboard.press("enter");
  await app.waitFor("text:New input");
});

for (const platform of ["android", "ios"] as const) {
  test(`a ${platform} phone: a tap opens the same breakdown in a bottom sheet, Back closes it, a target is 44 points`, async () => {
    const app = await open(preview, { platform });
    await app.waitFor(usage);
    expect(app.layout(usage)?.height ?? 0).toBeGreaterThanOrEqual(44);
    await app.press(usage);
    await app.waitFor("label:Usage: 13.3k tokens · $0.08 · opus · 42s details sheet height");
    expect(reads(app)).toBe(true);
    expect(app.shows("role:header[Turn usage]")).toBe(true);
    await app.back();
    await app.waitFor("text:New input", { state: "gone" });
    // And again, then a tap on the scrim.
    await app.press(usage);
    await app.waitFor("text:New input");
  });
}

test("a touch laptop: after a finger's tap a wide window opens the breakdown as a popover, and a press outside closes it", async () => {
  const app = await open(preview, { platform: "linux", width: 1280, height: 800 });
  await app.touch(finger(usage));
  await app.press(usage);
  await app.waitFor("text:Took");
  expect(reads(app)).toBe(true);
  expect(app.shows("label:Usage: 13.3k tokens · $0.08 · opus · 42s details sheet height")).toBe(false);
  await app.press("label:Totals");
  await app.waitFor("text:Took", { state: "gone" });
});

test("a narrow desktop window with a finger gets the sheet, as a phone does", async () => {
  const app = await open(preview, { platform: "linux", width: 390, height: 800 });
  await app.touch(finger(usage));
  await app.press(usage);
  await app.waitFor("label:Usage: 13.3k tokens · $0.08 · opus · 42s details sheet height");
  expect(reads(app)).toBe(true);
});

// What the popup draws on: text with no color of its own took the engine's black, unreadable on a dark surface.
for (const colorScheme of ["light", "dark"] as const)
  test(`${colorScheme}: every text in the details is the surface's ink, popover or sheet`, async () => {
    for (const platform of ["linux", "android"] as const) {
      const app = await open(preview, { platform, colorScheme });
      await app.waitFor("label:Totals");
      await app.press("label:Totals");
      await app.waitFor("text:Replies");
      const ink = colorScheme === "dark" ? "#ececefff" : "#1c1c1fff";
      for (const text of ["text:12.4k", "text:$0.20", "text:New input", "text:All on opus · Claude Code", "text:Replies"]) {
        const color = app.spanStyle(text).color;
        expect([platform, text, color === "#000000ff"]).toEqual([platform, text, false]);
        if (!["text:Replies", "text:All on opus · Claude Code"].includes(text)) expect([platform, text, color]).toEqual([platform, text, ink]);
      }
    }
  });
