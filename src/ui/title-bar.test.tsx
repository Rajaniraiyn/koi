import { expect, open, test } from "nsh/test";
import { targetTokens } from "../theme/tokens";

// The title row: the sidebar's, the conversation's (its header, Open a panel, the session's actions, Maximize) and the
// group's beside it (its tab, New tab, Maximize). None may cover another or be cut off.
const title = "Fix the title bar layout on the desktop and the secondary sidebar";
const items = [
  "text:Koi",
  "label:New session",
  "label:Hide sidebar",
  `text:${title}`,
  "text:work",
  "text:preview",
  "label:Open a panel",
  "label:New tab",
  "label:Session actions",
  "label:Maximize",
  "text:Changes",
  "label:Close Changes",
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
    // The conversation and the group beside it share the pane evenly: half of it is room enough for the bar.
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

/** The title row's last control: the rightmost Maximize (the rail of the group beside the conversation). */
function lastOf(app: Awaited<ReturnType<typeof open>>) {
  const xs = Array.from({ length: app.count("label:Maximize") }, (_, index) => app.layout(`label:Maximize >> nth=${index}`)?.x ?? -1);
  return `label:Maximize >> nth=${xs.indexOf(Math.max(...xs))}`;
}

test("the title row ends as a rail's controls do: no divider, its last control as far in from the rail's end as its first tab is from its start", async () => {
  // A pointer's dense rail: the last control's frame as far from the rail's end as the panel's tab is from its start.
  const desk = await open("../app/shell.preview.tsx", { platform: "linux", width: 1400, height: 760 });
  await desk.waitFor("label:Prompt");
  await desk.press("label:Open a panel beside");
  await desk.waitFor("id:tab");
  const toggle = glyphInset(desk, lastOf(desk), desk.layout(lastOf(desk))?.width ?? 0);
  const tab = desk.layout("id:tab");
  // The rail spans its island: the tab's start is measured from the island's.
  const island = Array.from({ length: desk.count("id:island") }, (_, index) => desk.layout(`id:island >> nth=${index}`)).find(
    (each) => each && tab && tab.x >= each.x && tab.x < each.x + each.width,
  );
  expect(toggle).toBeDefined();
  expect(toggle).toBe(tab && island ? tab.x - island.x : undefined);
  // A tablet: a finger's target on the same rail, as far in; its glyph (the bar's icon) a target's padding further,
  // about Material's 16 from the island's edge.
  const phone = await open("../app/shell.preview.tsx", { platform: "android", width: 1280, height: 800 });
  await phone.waitFor("label:Prompt");
  const target = targetTokens("android", "touch");
  expect(glyphInset(phone, lastOf(phone), target["icon-bar"])).toBe(typeof toggle === "number" ? toggle + (target.control - target["icon-bar"]) / 2 : undefined);
});
