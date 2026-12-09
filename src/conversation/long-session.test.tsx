import { expect, open, test } from "nsh/test";
import { pageSize } from "./transcript";

type App = Awaited<ReturnType<typeof open>>;
type Probe = { reads: number; distinct: number; ms: { stream: number[]; edit: number[]; append: number[]; type: number[] }; fetched: number[] };

async function probe(app: App): Promise<Probe> {
  await app.press("role:button[Report]");
  return JSON.parse(app.storage().probe);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Opens the long session: `total` messages in the store, `live` of them the chat's (the rest are pages). */
async function session(total: number, live: number) {
  const app = await open("./long-session.preview.tsx", { platform: "macos", width: 1100, height: 900, reducedMotion: true, storage: { session: `${total},${live},0` } });
  await app.waitFor("label:Prompt", { timeout: 60_000 });
  return app;
}

/** What one action costs: its reads of messages' parts and its synchronous time, as medians over `times`. */
async function cost(app: App, action: string, kind: "stream" | "edit", times = 9) {
  const reads: number[] = [];
  for (let n = 0; n < times; n++) {
    await app.press("role:button[Reset]");
    await app.press(`role:button[${action}]`);
    reads.push((await probe(app)).reads);
  }
  return { reads: median(reads), ms: median((await probe(app)).ms[kind]) };
}

async function measure(total: number, live: number) {
  const app = await session(total, live);
  await app.press("role:button[Reset]");
  await app.press("role:button[Type forty]");
  await app.waitUntil(() => (JSON.parse(app.storage().probe ?? "{}").ms?.type?.length ?? 0) > 0);
  const typing = await probe(app);
  const stream = await cost(app, "Stream chunk", "stream");
  const edit = await cost(app, "Edit old call", "edit");
  return { total, live, keystrokeMs: median(typing.ms.type), keystrokeReads: typing.reads, streamReads: stream.reads, streamMs: stream.ms, editReads: edit.reads, editMs: edit.ms };
}

test("measure: a long session's keystroke, stream chunk and old-call edit", async () => {
  const rows = [];
  for (const total of [100, 1000, 3000]) rows.push(await measure(total, total));
  rows.push(await measure(3000, 48));
  console.log(rows.map((row) => JSON.stringify(row)).join("\n"));
  const [small, , long, paged] = rows;
  // Typing reaches no message, and costs the same whatever the length (a generous bound: both are about a millisecond).
  for (const row of rows) expect(row.keystrokeReads).toBe(0);
  expect(long.keystrokeMs).toBeLessThan(2 * Math.max(small.keystrokeMs, 1));
  // A streamed chunk reads the live message and a handful around it, not the transcript: reads do not grow with its length.
  expect(long.streamReads).toBeLessThan(small.streamReads + 40);
  expect(paged.streamReads).toBeLessThan(small.streamReads + 40);
  expect(long.editReads).toBeLessThan(2000);
}, 600_000);

const prompts = "text:/^(Question|Run the checks, round|Review part|Split part|Ask me about|Look at this screenshot) \\d+/";
const paged = (platform: "macos" | "android") => open("./long-session.preview.tsx", platform === "macos"
  ? { platform, width: 1100, height: 900, reducedMotion: true, storage: { session: "3000,48,0" } }
  : { platform, width: 400, height: 800, reducedMotion: true, storage: { session: "3000,48,0" } });

const fetched = async (app: App) => (await probe(app)).fetched;

/** To the top of what shows, as a reader flinging the list does: the next page is read as the top comes near. */
async function toTop(app: App, times: number) {
  for (let step = 0; step < times; step++) {
    await app.scroll("id:conversation", -1_000_000);
    expect(app.count(prompts)).toBeLessThanOrEqual(60);
  }
}

for (const platform of ["macos", "android"] as const) {
  test(`${platform}: a 3000-message session mounts a few rows and reads each older page by itself near the top, once`, async () => {
    const app = await paged(platform);
    await app.waitFor("label:Prompt", { timeout: 60_000 });
    await app.waitFor(prompts);
    expect(app.count(prompts)).toBeLessThanOrEqual(60);
    expect(app.shows("role:button[Retry loading earlier messages]")).toBe(false);
    await toTop(app, 3);
    const cursors = await fetched(app);
    expect(cursors.length).toBe(3);
    expect(new Set(cursors).size).toBe(3);
    expect(app.shows("role:button[Retry loading earlier messages]")).toBe(false);
  }, 180_000);
}

test("far up, Scroll to end goes back without a read, and back up the pages read are still held: only those before them are read", async () => {
  const app = await paged("macos");
  await app.waitFor("label:Prompt", { timeout: 60_000 });
  await app.waitFor(prompts);
  expect(app.shows("role:button[Scroll to end]")).toBe(false);
  await toTop(app, 4);
  const first = await fetched(app);
  expect(first.length).toBe(4);
  await app.waitFor("role:button[Scroll to end]");
  await app.press("role:button[Reset]");
  await app.press("role:button[Scroll to end]");
  await app.waitFor("role:button[Scroll to end]", { state: "gone" });
  expect(await fetched(app)).toEqual([]);
  // The way back up passes the pages already held; the top asks for the one before them, and on. The drag goes on from
  // where the list is for twice the way it started from the end (nsh's `scroll`), so it pulls each page it brings in
  // down past the top again: how many it reads is the drag's, which of them is the transcript's. None is read twice.
  await toTop(app, 1);
  const again = await fetched(app);
  expect(again.length).toBeGreaterThan(0);
  expect(again).toEqual(again.map((_, index) => Math.min(...first) - (index + 1) * pageSize));
}, 300_000);
