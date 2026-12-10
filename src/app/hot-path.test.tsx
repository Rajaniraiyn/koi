import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
type Counts = ReturnType<App["workCounts"]>;

const minus = (a: Counts, b: Counts): Counts => ({ ops: a.ops - b.ops, commits: a.commits - b.commits, mountItems: a.mountItems - b.mountItems, layouts: a.layouts - b.layouts, textMeasures: a.textMeasures - b.textMeasures });
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const medians = (all: Counts[]): Counts => ({ ops: median(all.map((c) => c.ops)), commits: median(all.map((c) => c.commits)), mountItems: median(all.map((c) => c.mountItems)), layouts: median(all.map((c) => c.layouts)), textMeasures: median(all.map((c) => c.textMeasures)) });

/** The core's work one step causes, less what a press that changes nothing costs, as medians over `times`. */
async function cost(app: App, step: () => Promise<void>, times = 12) {
  const idle: Counts[] = [];
  const work: Counts[] = [];
  for (let n = 0; n < times; n++) {
    let before = app.workCounts();
    await app.press("role:button[Idle]");
    idle.push(minus(app.workCounts(), before));
    before = app.workCounts();
    await step();
    work.push(minus(app.workCounts(), before));
  }
  const base = medians(idle);
  const own = medians(work);
  return minus(own, base);
}

test("a streamed chunk and a keystroke cost the whole shell their own views alone", async () => {
  const app = await open("./hot-path.preview.tsx", { platform: "macos", width: 1280, height: 860, reducedMotion: true });
  await app.waitFor("label:Prompt");
  // A turn first, so the composer has a prompt to recall (Up and Down bind at the text's edges) and the session a row.
  await app.press("role:button[Start]");
  await app.waitFor("text:stream");
  await app.press("role:button[Finish]");
  const keystroke = await cost(app, () => app.type("label:Prompt", "x"));
  await app.press("role:button[Start]");
  for (let n = 0; n < 30; n++) await app.press("role:button[Chunk]"); // a reply long enough to have paragraphs
  const chunk = await cost(app, () => app.press("role:button[Chunk]"));
  const typingWhileStreaming = await cost(app, () => app.type("label:Prompt", "y"));
  console.log(JSON.stringify({ keystroke, chunk, typingWhileStreaming }));
  // A chunk reaches its own text (and the caret after it) in one commit; nothing else in the shell moves.
  expect(chunk.commits).toBe(1);
  expect(chunk.mountItems).toBeLessThanOrEqual(3);
  // A keystroke runs no binding of Koi's: what it commits is the editor's own (nsh's RichEditor, `nsh-upstream.md`).
  expect(keystroke.ops).toBeLessThanOrEqual(2);
  expect(typingWhileStreaming.ops).toBeLessThanOrEqual(2);
}, 120_000);
