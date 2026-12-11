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

// Slack for a chunk's own text (a new paragraph now and then) and the harness's own press.
const slack = 6;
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
