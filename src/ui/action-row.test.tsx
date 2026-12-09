import { expect, open, test } from "nsh/test";

const frame = (app: Awaited<ReturnType<typeof open>>, selector: string) => {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`no layout for ${selector}`);
  return layout;
};

// `ActionRow` (action-row.tsx): the actions in a row beside the text in a wide box, and below the medium container size
// in a column beside it, the first on top and both as wide, by the box's own width in one wide window; nothing is
// clipped either way, and the actions answer.
test("a row's actions sit in a row beside its text where its box is wide and in a column beside it where it is narrow", async () => {
  const app = await open("./action-row.preview.tsx", { platform: "linux", width: 1280, height: 600 });
  await app.waitFor("label:Wide notice");
  for (const [name, column] of [["Wide", false], ["Phone", true], ["Split", true]] as const) {
    const row = frame(app, `label:${name} notice`);
    const text = frame(app, `label:${name} notice >> text:/^The prompt cache expired/`);
    const compact = frame(app, `label:${name} notice >> role:button[Compact]`);
    const later = frame(app, `label:${name} notice >> role:button[Not now]`);
    for (const each of [text, compact, later]) {
      expect(each.clipped).toBe(false);
      expect(each.x + each.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
    }
    // Beside the text either way: it keeps the row's height free of an empty corner.
    expect(compact.x).toBeGreaterThanOrEqual(text.x + text.width);
    expect(later.x).toBeGreaterThanOrEqual(text.x + text.width);
    if (column) {
      // One over the other in the order given, as wide as each other.
      expect(later.y).toBeGreaterThanOrEqual(compact.y + compact.height);
      expect(Math.abs(later.width - compact.width)).toBeLessThan(0.5);
    } else {
      // On one line, in the order given.
      expect(compact.x + compact.width).toBeLessThanOrEqual(later.x);
      expect(Math.abs(later.y - compact.y)).toBeLessThan(0.5);
    }
  }
  await app.press("label:Phone notice >> role:button[Compact]");
  await app.waitFor("text:pressed: Phone compact");
});
