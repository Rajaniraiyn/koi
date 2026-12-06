import { expect, open, test } from "nsh/test";

// The title row: the sidebar's, the conversation's (its header, New tab, the session's actions, Maximize) and the
// secondary sidebar's (its tab, New tab, Maximize, its toggle). None may cover another or be cut off.
const title = "Fix the title bar layout on the desktop and the secondary sidebar";
const items = [
  "text:Koi",
  "label:New session",
  "label:Hide sidebar",
  `text:${title}`,
  "text:work",
  "text:preview",
  "label:New tab",
  "label:Session actions",
  "label:Maximize",
  "text:Changes",
  "label:Close Changes",
  "label:Hide secondary sidebar",
];

type Box = { name: string; x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

for (const width of [900, 1400])
  test(`at ${width} points the title bar's items neither overlap nor get cut off`, async () => {
    const app = await open("../app/shell.preview.tsx", { platform: "linux", width, height: 760 });
    await app.setViewport(width, 760);
    await app.press("label:Show session");
    await app.type("label:Prompt", `/rename ${title}`);
    await app.press("role:button[Send]");
    await app.waitFor(`text:${title}`);
    const row = app.layout("role:tablist >> nth=0");
    expect(row).not.toBeNull();
    // The side panel gives the conversation room before it crowds the bar: it shrinks toward its own least first.
    expect(row?.width ?? 0).toBeGreaterThanOrEqual(320);
    const bottom = (row?.y ?? 0) + (row?.height ?? 0);
    const boxes: Box[] = [];
    for (const selector of items)
      for (let index = 0; index < app.count(selector); index++) {
        const at = app.layout(`${selector} >> nth=${index}`);
        // Only what the title row shows: the session's title in the sidebar's list and the conversation are not in it.
        if (!at || at.hidden || at.y >= bottom) continue;
        expect(`${selector} cut off: ${at.clipped}`).toBe(`${selector} cut off: false`);
        boxes.push({ name: `${selector} #${index}`, ...at });
      }
    const clashes = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => overlaps(a, b)).map((b) => `${a.name} × ${b.name}`));
    expect(clashes).toEqual([]);
    // Each item sits in the middle of the row, as the window's controls do.
    for (const box of boxes) expect(Math.abs(box.y + box.height / 2 - (row?.y ?? 0) - (row?.height ?? 0) / 2)).toBeLessThan(3);
  });

/** How far a button's glyph sits from the right edge of the title bar it is in: its gap there and half its padding
 * around a glyph of `glyph` points. */
function glyphInset(app: Awaited<ReturnType<typeof open>>, selector: string, glyph: number) {
  const button = app.layout(selector);
  if (!button) return undefined;
  const bars = Array.from({ length: app.count("id:title-bar") }, (_, index) => app.layout(`id:title-bar >> nth=${index}`));
  const bar = bars.find((each) => each && button.x >= each.x && button.x + button.width <= each.x + each.width + 0.5);
  return bar && bar.x + bar.width - (button.x + button.width) + (button.width - glyph) / 2;
}

test("the secondary sidebar's toggle ends the title row as the other bars' trailing actions do: no divider, the bar's inset from the edge", async () => {
  // A pointer's dense bar: the same gap from the edge as the sidebar's trailing Hide sidebar.
  const desk = await open("../app/shell.preview.tsx", { platform: "linux", width: 1400, height: 760 });
  await desk.waitFor("label:Prompt");
  const toggle = glyphInset(desk, "label:Hide secondary sidebar", 0);
  expect(toggle).toBeDefined();
  expect(toggle).toBe(glyphInset(desk, "label:Hide sidebar", 0));
  // A phone on its side: a finger's target, its glyph 16 points from the edge (Material's and the phone's headers').
  const phone = await open("../app/shell.preview.tsx", { platform: "android", width: 900, height: 420 });
  await phone.waitFor("label:Prompt");
  expect(glyphInset(phone, "label:Hide secondary sidebar", 24)).toBe(16);
});
