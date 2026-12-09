import { expect, open, test } from "nsh/test";

const frame = (app: Awaited<ReturnType<typeof open>>, selector: string) => {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`no layout for ${selector}`);
  return layout;
};

for (const name of ["Wide", "Narrow"]) {
  test(`${name}: the tray's cards stack flush on the composer, inside its corners, centred`, async () => {
    const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
    await app.press("role:button[Cards 1]");
    await app.press("role:button[Cards 2]");
    await app.waitFor(`label:${name} plan`);
    const composer = frame(app, `label:${name} composer`);
    const cards = [`label:${name} plan`, `label:${name} queue`, `label:${name} composer >> label:/^The prompt cache expired/`].map((card) => frame(app, card));
    for (const card of cards) {
      // Inside the corners by the same inset on each side.
      const left = card.x - composer.x;
      const right = composer.x + composer.width - (card.x + card.width);
      expect(left).toBeGreaterThan(0);
      expect(Math.abs(left - right)).toBeLessThan(1);
    }
    // One stack: each card starts where the one above ends, and the last ends where the composer's card begins.
    for (let at = 1; at < cards.length; at++) expect(Math.abs(cards[at].y - (cards[at - 1].y + cards[at - 1].height))).toBeLessThan(1);
    expect(Math.abs(cards[0].y - composer.y)).toBeLessThan(1);
    const field = frame(app, `label:${name} composer >> label:Prompt`);
    const last = cards[cards.length - 1];
    expect(last.y + last.height).toBeLessThanOrEqual(field.y);
  });
}

test("a notice's actions answer, the tray empties, and a long notice keeps its actions in the narrow tray", async () => {
  const app = await open("./tray.preview.tsx", { platform: "android", width: 400, height: 900 });
  await app.waitFor("label:Narrow composer >> role:button[Compact]");
  await app.press("role:button[Short notice]");
  // Under the medium container size the actions stack in a column beside the text, the suggested one on top.
  const composer = frame(app, "label:Narrow composer");
  const text = frame(app, "label:Narrow composer >> text:/^The prompt cache expired/");
  const compact = frame(app, "label:Narrow composer >> role:button[Compact]");
  expect(compact.clipped).toBe(false);
  expect(compact.x + compact.width).toBeLessThanOrEqual(composer.x + composer.width);
  expect(compact.x).toBeGreaterThanOrEqual(text.x + text.width);
  const later = frame(app, "label:Narrow composer >> role:button[Not now]");
  expect(later.y).toBeGreaterThanOrEqual(compact.y + compact.height);
  await app.press("label:Narrow composer >> role:button[Compact]");
  await app.waitFor("text:pressed: Narrow compact");
  await app.press("label:Narrow composer >> role:button[Not now]");
  await app.waitFor("label:Narrow composer >> role:button[Compact]", { state: "gone" });
  await app.waitFor("role:button[Cards 0]");
});
