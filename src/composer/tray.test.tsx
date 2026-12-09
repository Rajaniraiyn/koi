import { expect, open, test } from "nsh/test";

const frame = (app: Awaited<ReturnType<typeof open>>, selector: string) => {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`no layout for ${selector}`);
  return layout;
};

test("Wide: the tray's cards stack flush on the composer, inside its corners, centred", async () => {
  const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
  await app.press("role:button[Cards 1]");
  await app.press("role:button[Cards 2]");
  await app.waitFor("label:Wide plan");
  const composer = frame(app, "label:Wide composer");
  const cards = ["label:Wide plan", "label:Wide queue", "label:Wide composer >> label:/^The prompt cache expired/"].map((card) => frame(app, card));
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
  const field = frame(app, "label:Wide composer >> label:Prompt");
  const last = cards[cards.length - 1];
  expect(last.y + last.height).toBeLessThanOrEqual(field.y);
  // A wide tray's notice is its text alone.
  expect(app.count("label:Wide composer >> text:Note")).toBe(0);
});

test("Narrow: the tray wraps the composer, its full width, and a notice reads as its kind, then its text", async () => {
  const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
  await app.press("role:button[Cards 1]");
  await app.press("role:button[Cards 2]");
  await app.waitFor("label:Narrow plan");
  const composer = frame(app, "label:Narrow composer");
  const cards = ["label:Narrow plan", "label:Narrow queue", "label:Narrow composer >> label:/^The prompt cache expired/"].map((card) => frame(app, card));
  for (const card of cards) {
    expect(Math.abs(card.x - composer.x)).toBeLessThan(1);
    expect(Math.abs(card.width - composer.width)).toBeLessThan(1);
  }
  for (let at = 1; at < cards.length; at++) expect(Math.abs(cards[at].y - (cards[at - 1].y + cards[at - 1].height))).toBeLessThan(1);
  expect(Math.abs(cards[0].y - composer.y)).toBeLessThan(1);
  const last = cards[cards.length - 1];
  expect(last.y + last.height).toBeLessThanOrEqual(frame(app, "label:Narrow composer >> label:Prompt").y);
  await app.waitFor("label:Narrow composer >> text:Note");
  const kind = frame(app, "label:Narrow composer >> text:Note");
  const text = frame(app, "label:Narrow composer >> text:/^The prompt cache expired/");
  expect(kind.x + kind.width).toBeLessThanOrEqual(text.x);
});

/** The deck's cards, as the Short room's tray stacks them. */
const deck = (app: Awaited<ReturnType<typeof open>>) =>
  ["label:Short queue", "label:Short composer >> label:/^The prompt cache expired/"].map((card) => frame(app, card));
const stackedAt = (cards: { y: number; height: number }[]) => cards.every((card) => Math.abs(card.y - cards[0].y) < 1 && Math.abs(card.height - cards[0].height) < 1);

test("Short: two cards stack into a deck one card tall, with their count; a press fans it, Escape and a press outside stack it", async () => {
  const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
  await app.press("role:button[Show Both]");
  await app.press("role:button[Show Wide]");
  await app.press("role:button[Show Narrow]");
  // One card: no deck.
  await app.waitFor("label:Short composer >> label:/^The prompt cache expired/");
  expect(app.count("label:Short composer >> role:button[/cards$/]")).toBe(0);
  await app.press("role:button[Cards 1]");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
  // The newest stands in front; the other behind it, the deck as tall as the front card and the edges above it.
  expect(stackedAt(deck(app))).toBe(true);
  const composer = frame(app, "label:Short composer");
  const [queue] = deck(app);
  expect(queue.y - composer.y).toBeGreaterThan(0);
  // Every card stays heard.
  expect(app.accessibility("label:Short composer >> label:/^The prompt cache expired/")).not.toBeNull();
  expect(app.accessibility("label:Short queue")).not.toBeNull();
  await app.press("label:Short composer >> role:button[Show all 2 cards]");
  await app.waitFor("label:Short composer >> role:button[Stack the 2 cards]");
  expect(app.accessibility("label:Short composer >> role:button[Stack the 2 cards]")?.expanded).toBe(true);
  await app.waitUntil(() => !stackedAt(deck(app)));
  await app.keyboard.press("escape");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
  await app.waitUntil(() => stackedAt(deck(app)));
  // A press on the deck itself fans it; one outside it stacks it.
  await app.press("label:Short composer >> label:Short queue");
  await app.waitFor("label:Short composer >> role:button[Stack the 2 cards]");
  await app.press("label:Short composer >> label:Prompt");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
});

test("Short: a hover fans the deck and leaving stacks it; a press keeps it fanned", async () => {
  const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
  await app.press("role:button[Show Both]");
  await app.press("role:button[Show Wide]");
  await app.press("role:button[Show Narrow]");
  await app.press("role:button[Cards 1]");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
  // A test's press is a touch; a mouse's move this soon after one is the touch's echo, not a hover (`lib/input`).
  await app.wait(1000);
  const toggle = "label:Short composer >> role:button[Show all 2 cards]";
  await app.hover("label:Short queue");
  // Fanned for the hover alone: its toggle still offers to keep it so.
  await app.waitUntil(() => app.accessibility(toggle)?.expanded === true);
  await app.waitUntil(() => !stackedAt(deck(app)));
  await app.hover("role:button[Toast]");
  await app.waitUntil(() => app.accessibility(toggle)?.expanded === false);
  await app.waitUntil(() => stackedAt(deck(app)));
  // A press on the toggle a hover fanned keeps it fanned once the pointer leaves.
  await app.wait(1000);
  await app.hover("label:Short queue");
  await app.waitUntil(() => app.accessibility(toggle)?.expanded === true);
  await app.press(toggle);
  await app.waitFor("label:Short composer >> role:button[Stack the 2 cards]");
  await app.hover("role:button[Toast]");
  await app.wait(300);
  expect(app.count("label:Short composer >> role:button[Stack the 2 cards]")).toBe(1);
});

test("Short: a waiting card stands in front; cards coming and going while fanned keep it fanned, and one card is no deck", async () => {
  const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
  await app.press("role:button[Show Both]");
  await app.press("role:button[Show Wide]");
  await app.press("role:button[Show Narrow]");
  await app.press("role:button[Cards 1]");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
  // Fanned, a waiting card arrives (by a key, not a press, which would stack it): it stays fanned and counts it, and
  // the live region says it.
  await app.press("label:Short composer >> role:button[Show all 2 cards]");
  await app.waitFor("label:Short composer >> role:button[Stack the 2 cards]");
  await app.keyboard.press("alt+w");
  await app.waitFor("label:Short composer >> role:button[Stack the 3 cards]");
  // The card's text and the live region's.
  await app.waitUntil(() => app.count("label:Short composer >> text:Reconnecting to the desk…") === 2);
  const waiting = frame(app, "label:Short composer >> label:Reconnecting to the desk…");
  await app.keyboard.press("escape");
  await app.waitFor("label:Short composer >> role:button[Show all 3 cards]");
  // Stacked, the deck is as tall as the waiting card, in front though the queue is taller and newer than the notice.
  await app.waitUntil(() => stackedAt(deck(app)));
  expect(Math.abs(deck(app)[0].height - waiting.height)).toBeLessThanOrEqual(1);
  // A card leaving while fanned: one is left, so no deck.
  await app.press("label:Short composer >> role:button[Show all 3 cards]");
  await app.waitFor("label:Short composer >> role:button[Stack the 3 cards]");
  await app.keyboard.press("alt+w");
  await app.waitFor("label:Short composer >> role:button[Stack the 2 cards]");
  await app.press("role:button[Cards 2]");
  await app.press("role:button[Cards 3]");
  await app.waitFor("role:button[Cards 0]");
  await app.press("role:button[Cards 0]");
  await app.waitFor("label:Short composer >> label:/^The prompt cache expired/");
  expect(app.count("label:Short composer >> role:button[/cards$/]")).toBe(0);
});

test("Short: the keyboard's focus reaching a card's action fans the deck, and Escape stacks it", async () => {
  const app = await open("./tray.preview.tsx", { platform: "macos", width: 1100, height: 900 });
  await app.press("role:button[Show Both]");
  await app.press("role:button[Show Wide]");
  await app.press("role:button[Show Narrow]");
  await app.press("role:button[Cards 1]");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
  for (let tab = 0; tab < 40 && app.count("label:Short composer >> role:button[Stack the 2 cards]") === 0; tab++) await app.keyboard.press("tab");
  await app.waitFor("label:Short composer >> role:button[Stack the 2 cards]");
  await app.keyboard.press("escape");
  await app.waitFor("label:Short composer >> role:button[Show all 2 cards]");
});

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
