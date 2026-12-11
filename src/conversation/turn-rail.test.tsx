import { expect, open, test } from "nsh/test";
import { sleep } from "../lib/sleep";
import { previewOf, readPrompts } from "./prompt-index";
import { placeOn, promptOn, railPlace, railWidth, ticksOf, trackOf, wheelStep } from "./turn-rail";
import { promptAt, thumbTop } from "./turn-scrubber";

const panes = { rail: "panes" };

test("a few turns get a tick each; more than the rail holds share ticks, every turn in one", () => {
  expect(ticksOf(4, 400)).toEqual([0, 1, 2, 3].map((at) => ({ first: at, last: at })));
  const shared = ticksOf(60, 120);
  expect(shared).toHaveLength(20);
  expect(shared[0].first).toBe(0);
  expect(shared.at(-1)?.last).toBe(59);
  for (let at = 1; at < shared.length; at++) expect(shared[at].first).toBe(shared[at - 1].last + 1);
});

test("every point of the track is a prompt: each prompt's place gives it back, the ends hold past the track", () => {
  // A short session has room to spare; a long one the rail's height, less the room kept for the ends.
  expect(trackOf(4, 400)).toBe(36);
  expect(trackOf(600, 800)).toBe(736);
  for (const count of [2, 4, 600]) {
    const track = trackOf(count, 800);
    for (const index of [0, 1, count >> 1, count - 2, count - 1]) expect(promptOn(placeOn(index, count, track), count, track)).toBe(index);
  }
  expect(promptOn(-20, 600, 736)).toBe(0);
  expect(promptOn(900, 600, 736)).toBe(599);
  // Between two places, the nearer prompt.
  expect(promptOn(5, 4, 36)).toBe(0);
  expect(promptOn(7, 4, 36)).toBe(1);
});

test("a wheel's notch steps a turn; a touchpad's travel adds up to one", () => {
  expect(wheelStep({ delta: { x: 0, y: 3 }, deltaMode: "lines" }, 0)).toEqual({ steps: 1, carried: 0 });
  expect(wheelStep({ delta: { x: 0, y: -3 }, deltaMode: "lines" }, 0)).toEqual({ steps: -1, carried: 0 });
  const first = wheelStep({ delta: { x: 0, y: 30 }, deltaMode: "points" }, 0);
  expect(first.steps).toBe(0);
  expect(wheelStep({ delta: { x: 0, y: 30 }, deltaMode: "points" }, first.carried).steps).toBe(1);
  // Turning back drops what was carried the other way.
  expect(wheelStep({ delta: { x: 0, y: -30 }, deltaMode: "points" }, first.carried)).toEqual({ steps: 0, carried: -30 });
});

test("a preview is the prompt on one run of lines, cut short", () => {
  expect(previewOf("Fix\n\n  the build")).toBe("Fix the build");
  expect(previewOf("x".repeat(400))).toHaveLength(280);
  expect(previewOf("  ")).toBe("Prompt with images");
});

test("the scrubber's thumb stands at a prompt's share of the track, and the prompt under it is the nearest", () => {
  expect(thumbTop(0, 600, 700)).toBe(0);
  expect(thumbTop(599, 600, 700)).toBe(700);
  expect(thumbTop(1, 2, 100)).toBe(100);
  for (const index of [0, 1, 17, 299, 598, 599]) expect(promptAt(thumbTop(index, 600, 700), 600, 700)).toBe(index);
  // Past either end of the track the finger holds the first or last prompt.
  expect(promptAt(-50, 600, 700)).toBe(0);
  expect(promptAt(900, 600, 700)).toBe(599);
  expect(promptAt(10, 1, 100)).toBe(0);
});

test("a host with no index is read page by page, the pages' newest-first rows joined oldest first", async () => {
  const rows = Array.from({ length: 7 }, (_, ordinal) => ({ ordinal, id: `p${ordinal}`, preview: `Prompt ${ordinal}` }));
  const reads: (number | undefined)[] = [];
  const paged = {
    async prompts(_id: string, before?: number) {
      reads.push(before);
      const page = rows.filter((row) => before === undefined || row.ordinal < before).slice(-3).reverse();
      return { rows: page, before: page.at(-1)?.ordinal ? page.at(-1)?.ordinal : undefined };
    },
  };
  expect((await readPrompts(paged, "s")).map(({ id }) => id)).toEqual(rows.map(({ id }) => id));
  expect(reads).toEqual([undefined, 4, 1]);
  // A host with the index reads it once.
  const indexed = { promptIndex: async () => rows };
  expect(await readPrompts(indexed, "s")).toBe(rows);
});

// The few-prompt pane's rail: 4 prompts 12 points apart, its target reaching 8 points past the first and last.
const few = "id:pane Few >> id:prompt-rail";
const placeOf = (index: number) => ({ x: 16, y: 8 + index * 12 });

test("a press on the rail jumps to the prompt under it, and Mod+Alt+Up and Down step", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "macos", width: 900, height: 600, storage: panes });
  await app.waitFor("text:Few: turn 4 of 4");
  await app.press(few, { position: placeOf(1) });
  await app.waitFor("text:Few: turn 2 of 4");
  // Past the first prompt's place, inside the target's reach: still the first.
  await app.press(few, { position: { x: 16, y: 2 } });
  await app.waitFor("text:Few: turn 1 of 4");
  // The newest rail has the keys (here the scrubbed pane's): each step goes on from the last.
  await app.keyboard.press("mod+alt+up");
  await app.keyboard.press("mod+alt+up");
  await app.waitFor("text:Scrubbed: turn 598 of 600");
  await app.keyboard.press("mod+alt+down");
  await app.waitFor("text:Scrubbed: turn 599 of 600");
});

test("the pointer on the rail shows the prompt under it at once, where it stands and when it was sent", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "macos", width: 900, height: 600, storage: panes });
  await app.waitFor("text:Few: turn 4 of 4");
  // The middle of the few-prompt rail is between the second and third prompts, nearer the third.
  await app.hover(few);
  await app.waitFor("text:Add a test for the composer's history");
  await app.waitFor("text:3 of 4 · 2 hours ago");
});

test("the rail takes the keyboard's focus: the arrows aim, Enter and Space jump", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "linux", width: 900, height: 600, storage: panes });
  await app.waitFor("text:Few: turn 4 of 4");
  await app.keyboard.press("tab");
  await app.keyboard.press("up");
  await app.waitFor("text:3 of 4 · 2 hours ago");
  await app.keyboard.press("enter");
  await app.waitFor("text:Few: turn 3 of 4");
  await app.keyboard.press("home");
  await app.waitFor("text:Fix the failing build on main");
  await app.keyboard.press("space");
  await app.waitFor("text:Few: turn 1 of 4");
});

// The long session: 600 prompts in the store, the chat holding the last few.
const verbs = ["Fix", "Explain", "Rewrite", "Add a test for", "Profile", "Rename", "Review", "Document"];
const topics = ["the failing build", "the sidebar flicker", "the composer's history", "the store's migration", "the scroll position", "the phone layout", "the update check", "the theme tokens", "the sync backoff", "the diff view"];
/** Prompt number `number`'s first line, as the preview writes it. */
const promptText = (number: number) => `${verbs[(number - 1) % verbs.length]} ${topics[((number - 1) * 7) % topics.length]} (${number})`;
const long = (extra: Record<string, string> = {}) => ({ session: "600,5,0", ...extra });
const probeOf = (app: { storage(): Record<string, string> }) => JSON.parse(app.storage().probe ?? '{"index":0,"fetched":[]}') as { index: number; fetched: number[] };

test("the rail lists every prompt of the store, read once, though the chat holds five of them", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: long() });
  await app.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  // The rail's middle is the middle of the session, which no page has been read for.
  await app.hover("id:prompt-rail");
  await app.waitUntil(() => app.texts().some((text) => /^\d+ of 600/.test(text) && Number(/^(\d+)/.exec(text)?.[1]) > 280 && Number(/^(\d+)/.exec(text)?.[1]) < 320));
  expect(app.shows(`text:${promptText(300)}`)).toBe(false);
  expect(probeOf(app).index).toBe(1);
  // The window is shorter than a page, so the store's page before it is read to fill it; nothing more.
  expect(probeOf(app).fetched.length).toBeLessThanOrEqual(1);
});

test("a jump to a prompt whose page is not held reads the pages back to it, shows it, and leaves the rest unread", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: long() });
  await app.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  const before = probeOf(app).fetched.length;
  // Thirty-five prompts back: past the page the window filled itself with, within one more.
  for (let step = 0; step < 35; step++) await app.keyboard.press("mod+alt+up");
  await app.waitFor(`text:${promptText(565)}`, { timeout: 30_000 });
  const read = probeOf(app).fetched.length - before;
  expect(read).toBeGreaterThanOrEqual(1);
  expect(read).toBeLessThanOrEqual(3);
  expect(app.shows(`text:${promptText(1)}`)).toBe(false);
  expect(probeOf(app).index).toBe(1);
});

test("Settings turns the tracker off: no rail under a pointer, no scrubber under a finger", async () => {
  const off = { preferences: JSON.stringify({ promptTracker: false }) };
  const desktop = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: long(off) });
  await desktop.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  expect(desktop.shows("id:prompt-rail")).toBe(false);
  const phone = await open("./turn-rail.preview.tsx", { platform: "android", width: 400, height: 820, storage: long(off) });
  await phone.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  expect(phone.shows("label:Prompts")).toBe(false);
});

test("a finger gets the scrubber and a mouse the ticks, never both", async () => {
  const mouse = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: long() });
  await mouse.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  expect(mouse.shows("label:Prompts")).toBe(false);
  expect(mouse.shows("id:prompt-rail")).toBe(true);
  const finger = await open("./turn-rail.preview.tsx", { platform: "android", width: 400, height: 820, storage: long() });
  await finger.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  await finger.waitFor("label:Prompts");
  expect(finger.shows("id:prompt-rail")).toBe(false);
});

test("dragging the thumb up the track previews prompts and lets go on a far one, reading only the pages down to it", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "android", width: 400, height: 820, storage: long() });
  await app.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  await app.waitFor("label:Prompts");
  const before = probeOf(app).fetched.length;
  await app.drag("label:Prompts", { y: -220 }, { hold: 0 });
  await app.waitUntil(() => app.texts().some((text) => /\((\d+)\)/.test(text) && Number(/\((\d+)\)/.exec(text)?.[1]) < 560), { timeout: 30_000 });
  const shown = app.texts().flatMap((text) => /^[A-Z][\w' ]+ \((\d+)\)/.exec(text)?.[1] ?? []).map(Number);
  expect(Math.min(...shown)).toBeGreaterThan(300);
  const read = probeOf(app).fetched.length - before;
  expect(read).toBeGreaterThan(2);
  // 600 prompts are 25 pages; the jump read the ones down to its prompt, not all of them.
  expect(read).toBeLessThan(20);
});

test("the rail has a gutter of its own where the pane has room beside the thread, and an edge overlay where it has not", async () => {
  // The room is the pane's, whatever the OS: the thread is 784 wide, so each side needs the rail's width.
  expect(railPlace(784 + 2 * railWidth, 784)).toBe("gutter");
  expect(railPlace(784 + 2 * railWidth - 1, 784)).toBe("overlay");
  expect(railPlace(0, 784)).toBe("overlay");
  const wide = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: { session: "600,5,0", pane: "1000" } });
  await wide.waitFor("id:prompt-rail", { timeout: 30_000 });
  expect(wide.shows("id:rail-edge")).toBe(false);
  const narrow = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: { session: "600,5,0", pane: "600" } });
  await narrow.waitFor("id:prompt-rail", { timeout: 30_000 });
  await narrow.waitFor("id:rail-edge");
  await narrow.hover("id:rail-edge");
  await narrow.waitFor("id:rail-edge", { state: "gone" });
});

const find = { session: "600,5,0", find: "on" };

test("a search hit lands on its message: the pages back to it are read, the list goes to its turn and marks it for a moment", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: find });
  await app.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  expect(app.shows(`text:${promptText(300)}`)).toBe(false);
  await app.press("role:button[Find in palette]");
  await app.waitFor(`text:${promptText(300)}`, { timeout: 30_000 });
  // Only the pages down to it were read, and none of the prompts before it are drawn.
  expect(app.shows(`text:${promptText(1)}`)).toBe(false);
  // The turn's mark is the selection's wash; it is let go after its hold.
  const wash = () => app.viewStyle("id:turn p299")?.backgroundColor;
  const marked = wash();
  expect(marked).toMatch(/^#[0-9a-f]{6,8}$/);
  expect(marked).not.toBe("#00000000");
  await sleep(2_500);
  expect([undefined, "#00000000"]).toContain(wash());
});

test("a session opened from the sidebar's search lands on the best hit it found there", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "linux", width: 1100, height: 800, storage: find });
  await app.waitFor(`text:${promptText(600)}`, { timeout: 30_000 });
  await app.press("role:button[Open from search]");
  await app.waitFor(`text:${promptText(300)}`, { timeout: 30_000 });
  expect(app.shows(`text:${promptText(1)}`)).toBe(false);
});
