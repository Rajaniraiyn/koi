// Budgets for a streamed chunk (docs/architecture/rendering.md, stage 3): the core's work for one piece of a reply is the
// same whatever the session holds before it: how many agents its turns started, how many turns there are, how deep the
// agents nest, how many asks wait. A chunk touches the streaming turn's own views alone.
import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
type Counts = ReturnType<App["workCounts"]>;

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** The core's work one chunk causes, less what a press that changes nothing costs: medians over `times`. */
async function chunkCost(storage: Record<string, string>, times = 9) {
  const app = await open("./chunk-budget.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage });
  await app.waitFor("role:button[Start]", { timeout: 120_000 });
  await app.press("role:button[Start]");
  await app.waitFor("text:stream");
  // A reply long enough to have paragraphs, and the first chunks' own mounts behind it.
  for (let n = 0; n < 20; n++) await app.press("role:button[Chunk]");
  const spent = async (press: string) => {
    const before: Counts = app.workCounts();
    await app.press(press);
    const after: Counts = app.workCounts();
    return { ops: after.ops - before.ops, mountItems: after.mountItems - before.mountItems, commits: after.commits - before.commits };
  };
  const ops: number[] = [];
  const items: number[] = [];
  for (let n = 0; n < times; n++) {
    const idle = await spent("role:button[Idle]");
    const chunk = await spent("role:button[Chunk]");
    ops.push(chunk.ops - idle.ops);
    items.push(chunk.mountItems - idle.mountItems);
  }
  return { ops: median(ops), mountItems: median(items) };
}

/** What the turn grouping and the fold read for one chunk: messages looked at, turns stepped over, replies taken apart. */
async function groupingCost(storage: Record<string, string>, times = 5) {
  const app = await open("./chunk-budget.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage });
  await app.waitFor("role:button[Start]", { timeout: 120_000 });
  await app.press("role:button[Start]");
  await app.waitFor("text:stream");
  for (let n = 0; n < 5; n++) await app.press("role:button[Chunk]");
  const tally = async () => {
    await app.press("role:button[Read]");
    const [messages, turns, folded] = (app.texts().find((text) => text.startsWith("grouped ")) ?? "").split(" ").slice(1).map(Number);
    return { messages, turns, folded };
  };
  const spent = { messages: [] as number[], turns: [] as number[], folded: [] as number[] };
  for (let n = 0; n < times; n++) {
    const before = await tally();
    await app.press("role:button[Chunk]");
    const after = await tally();
    spent.messages.push(after.messages - before.messages);
    spent.turns.push(after.turns - before.turns);
    spent.folded.push(after.folded - before.folded);
  }
  return { messages: median(spent.messages), turns: median(spent.turns), folded: median(spent.folded) };
}

// Slack for a chunk's own text (a new paragraph now and then) and the harness's own press.
const slack = 6;
/** Turns of 30 and 300 differ by the mounts of a longer window (measured 692 vs 701 at start). */
const edgeSlack = 16;
/** What a plain chunk costs on its own (measured 8 ops, 2 mount items): no session may cost more than this much. */
const ceiling = 14;

test("a chunk costs the same ops at 3, 10 and 40 agents per turn", async () => {
  const few = await chunkCost({ turns: "30", agents: "3" });
  const some = await chunkCost({ turns: "30", agents: "10" });
  const many = await chunkCost({ turns: "30", agents: "40" });
  console.log(`chunk ops by agents ${JSON.stringify({ 3: few, 10: some, 40: many })}`);
  expect(few.ops).toBeLessThanOrEqual(ceiling);
  expect(some.ops).toBeLessThanOrEqual(few.ops + slack);
  expect(many.ops).toBeLessThanOrEqual(few.ops + slack);
  expect(many.mountItems).toBeLessThanOrEqual(few.mountItems + 2);
}, 600_000);

test("a chunk costs the same ops at 30 and 300 turns", async () => {
  const short = await chunkCost({ turns: "30", agents: "3" });
  const long = await chunkCost({ turns: "300", agents: "3" });
  console.log(`chunk ops by turns ${JSON.stringify({ 30: short, 300: long })}`);
  expect(short.ops).toBeLessThanOrEqual(ceiling);
  expect(long.ops).toBeLessThanOrEqual(short.ops + slack);
}, 600_000);

test("a chunk costs the same ops under pending asks and deep agents", async () => {
  const plain = await chunkCost({ turns: "30", agents: "3", depth: "3", pending: "0" });
  const heavy = await chunkCost({ turns: "30", agents: "12", depth: "12", pending: "20" });
  console.log(`chunk ops by depth and asks ${JSON.stringify({ plain, heavy })}`);
  expect(heavy.ops).toBeLessThanOrEqual(Math.max(plain.ops + slack, ceiling));
}, 600_000);

test("a chunk groups the same messages at 30 and at 300 turns", async () => {
  const short = await groupingCost({ turns: "30", agents: "3" });
  const long = await groupingCost({ turns: "300", agents: "3" });
  console.log(`chunk grouping by turns ${JSON.stringify({ 30: short, 300: long })}`);
  // The streamed reply and the turn it belongs to: a few messages, a turn or two, one reply folded, whatever the session holds.
  expect(long.messages).toBeLessThanOrEqual(short.messages);
  expect(long.turns).toBeLessThanOrEqual(short.turns);
  expect(long.folded).toBeLessThanOrEqual(short.folded);
  expect(long.messages).toBeLessThanOrEqual(8);
  expect(long.turns).toBeLessThanOrEqual(3);
  expect(long.folded).toBeLessThanOrEqual(2);
}, 600_000);

/** The core's work a turn's start and its end cause, less the idle press: the agents rows of the other turns stay asleep. Medians of
 * cycles after one that warms the views up. */
async function turnEdgeCost(storage: Record<string, string>, times = 3) {
  const app = await open("./chunk-budget.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage });
  await app.waitFor("role:button[Start]", { timeout: 120_000 });
  const spent = async (press: string) => {
    const before: Counts = app.workCounts();
    await app.press(press);
    return app.workCounts().ops - before.ops;
  };
  const starts: number[] = [];
  const finishes: number[] = [];
  for (let cycle = 0; cycle <= times; cycle++) {
    const idle = await spent("role:button[Idle]");
    const start = (await spent("role:button[Start]")) - idle;
    for (let n = 0; n < 3; n++) await app.press("role:button[Chunk]");
    await app.press("role:button[Idle]");
    const finish = (await spent("role:button[Finish]")) - idle;
    await app.press("role:button[Idle]");
    if (cycle > 0) (starts.push(start), finishes.push(finish));
  }
  return { start: median(starts), finish: median(finishes) };
}

test("a turn's start and end cost the same ops at 30 and 300 turns", async () => {
  // Without the prompt tracker, which has a tick per prompt up to what fits its height and moves each when a prompt comes:
  // what is compared is the turns' own cost (the agents rows of the turns before stay asleep).
  const short = await turnEdgeCost({ turns: "30", agents: "3", tracker: "off" });
  const long = await turnEdgeCost({ turns: "300", agents: "3", tracker: "off" });
  console.log(`turn start and end ops by turns ${JSON.stringify({ 30: short, 300: long })}`);
  expect(long.start).toBeLessThanOrEqual(short.start + edgeSlack);
  expect(long.finish).toBeLessThanOrEqual(short.finish + edgeSlack);
}, 600_000);
