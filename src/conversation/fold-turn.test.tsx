import { expect, open, test } from "nsh/test";

// The scripted turn (`fold.preview.tsx`): words, two reads, a failed edit and one that went through, three plan writes,
// words before a command that waits for approval, then the answer.
const summary = "role:button[Read 2 files]";
const answer = "text:/^The loader now reads/";

const start = async (options: { width?: number; platform?: "macos" | "android"; activity?: "zen" } = {}) => {
  const app = await open("./fold.preview.tsx", { platform: options.platform ?? "macos", width: options.width, height: 1000, storage: { preferences: JSON.stringify({ activity: options.activity }) } });
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "fix the config test");
  await app.press("role:button[Send]");
  await app.waitFor("role:button[Allow]");
  return app;
};
const finished = async (options?: { width?: number; platform?: "macos" | "android" }) => {
  const app = await start(options);
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.waitFor(answer);
  return app;
};

test("Zen keeps approvals and failures visible and shows the final reply when work finishes", async () => {
  const app = await start({ platform: "android", activity: "zen" });
  const failure = "text:String to replace not found in file.";
  await app.waitFor(failure);
  expect(app.shows("text:I'll look at the config loader first.")).toBe(false);
  expect(app.shows("role:button[Read src/config.ts]")).toBe(false);
  await app.press("role:button[Allow]");
  await app.waitFor(answer);
  expect(app.shows(failure)).toBe(true);
  expect(app.shows("text:Now the tests, which need to run a command.")).toBe(false);
  expect(app.shows("role:button[bun test config]")).toBe(false);
});

test("work and narration stay in order as the turn settles; collapse hides the steps only", async () => {
  const app = await start();
  await app.waitFor("label:Waiting for you");
  expect(app.accessibility(summary)?.expanded).toBe(true);
  expect(app.accessibility("label:Waiting for you")?.busy).toBe(true);
  const intro = app.layout("text:I'll look at the config loader first.");
  const read = app.layout("role:button[Read src/config.ts]");
  const explanation = app.layout("text:Now the tests, which need to run a command.");
  if (!intro || !read || !explanation) throw new Error("no timeline layout");
  expect(intro.y).toBeLessThan(read.y);
  expect(read.y).toBeLessThan(explanation.y);

  await app.press(summary);
  await app.waitFor("role:button[Read src/config.ts]", { state: "gone" });
  expect(app.shows("role:button[Allow]")).toBe(true);
  await app.keyboard.press("mod+enter");
  await app.waitFor(answer);
  await app.waitFor(summary);
  expect(app.accessibility(summary)?.expanded).toBe(false);
  expect(app.shows("role:button[bun test config]")).toBe(true);
  expect(app.shows("text:Now the tests, which need to run a command.")).toBe(true);
  expect(app.shows("text:I'll look at the config loader first.")).toBe(true);
});

test("main transcript groups open independently on either side of narration", async () => {
  const app = await open("./fold.preview.tsx", { platform: "android", width: 390, height: 1000 });
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "/groups");
  await app.press("role:button[Send]");
  const reads = "role:button[Read 2 files]";
  const commands = "role:button[Ran 2 commands]";
  const narration = "text:The config is ready to test.";
  await app.waitFor(commands);
  const y = (selector: string) => app.layout(selector)?.y ?? -1;
  expect(y(reads)).toBeLessThan(y(narration));
  expect(y(narration)).toBeLessThan(y(commands));
  await app.press(reads);
  await app.waitFor("role:button[Read src/config.ts]", { state: "gone" });
  expect(app.accessibility(commands)?.expanded).toBe(true);
  expect(app.shows("role:button[bun test config]")).toBe(true);
  await app.press(commands);
  await app.waitFor("role:button[bun test config]", { state: "gone" });
  await app.press(reads);
  await app.waitFor("role:button[Read src/config.ts]");
  expect(app.accessibility(commands)?.expanded).toBe(false);
});

test("a call's row keeps its place sideways from its approval card to the log it folds into", async () => {
  const app = await start();
  const call = "role:button[bun test config]";
  const asked = app.layout(call);
  await app.press("role:button[Allow]");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  await app.waitFor("role:button[Read src/config.ts]");
  const logged = app.layout(call);
  const read = app.layout("role:button[Read src/config.ts]");
  if (!asked || !logged || !read) throw new Error("no layout");
  // The card reaches into the margin as far as its padding: only its hairline is left between.
  expect(Math.abs(asked.x - logged.x)).toBeLessThanOrEqual(1);
  expect(read.x).toBeGreaterThan(logged.x);
});

test("a finished turn opens into its steps, one plan among them, and closes again; its footer says what it changed and used", async () => {
  const app = await finished();
  // The footer: the file it changed, and what it used.
  await app.waitFor("text:1 file changed");
  expect(app.shows("text:/^12\\.4k tokens · \\$0\\.08/")).toBe(true);
  await app.waitFor("role:button[Read src/config.ts]");
  expect(app.accessibility(summary)?.expanded).toBe(true);
  // Interim words, the failed edit's message, the plan once (closed: the live plan is over the composer).
  expect(app.shows("text:I'll look at the config loader first.")).toBe(true);
  expect(app.shows("text:String to replace not found in file.")).toBe(true);
  expect(app.count("role:button[Plan]")).toBe(1);
  expect(app.shows("label:To-dos")).toBe(false);
  // It opens in the plan panel, not in the thread.
  expect(app.accessibility("role:button[Plan]")?.description).toBe("Opens in the plan panel");
  await app.press(summary);
  await app.waitFor("role:button[Read src/config.ts]", { state: "gone" });
  expect(app.accessibility(summary)?.expanded).toBe(false);
});

test("an opened turn stays open across a session switch, and a row's detail with it", async () => {
  const app = await finished();
  await app.press("role:button[bun test config]");
  await app.waitFor("label:Command output");
  await app.press("role:button[Second]");
  await app.waitFor("text:What should we work on?");
  await app.press("role:button[First]");
  await app.waitFor("role:button[Read src/config.ts]");
  expect(app.shows("label:Command output")).toBe(true);
});

test("a turn of words alone has no summary; Mod+Alt+E opens and closes the turn being read", async () => {
  const app = await finished();
  await app.type("label:Prompt", "/quick");
  await app.press("role:button[Send]");
  await app.waitFor("text:/^Yes: the loader reads/");
  await app.waitFor("role:button[Stop]", { state: "gone" });
  expect(app.count(summary)).toBe(1);
  // The turn being read has no steps: the shortcut toggles the nearest one above that has.
  await app.keyboard.press("mod+alt+e");
  await app.waitFor("role:button[Read src/config.ts]", { state: "gone" });
  await app.keyboard.press("mod+alt+e");
  await app.waitFor("role:button[Read src/config.ts]");
});

test("narrow or wide, the turn folds the same way", async () => {
  for (const width of [390, 1400]) {
    const app = await finished({ width });
    expect([width, app.count(summary), app.shows(answer), app.shows("role:button[Read src/config.ts]")]).toEqual([width, 1, true, true]);
    // The summary's words end inside the thread's padding (its hover wash may reach into it, as every row's does).
    const box = app.layout(`${summary} >> text:Read 2 files`);
    if (!box) throw new Error("no summary");
    expect([width, box.x + box.width <= width - 16]).toEqual([width, true]);
  }
});

test("a long log ends in Hide steps, which closes it", async () => {
  const app = await open("./fold.preview.tsx", { platform: "macos", height: 1000 });
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "/long");
  await app.press("role:button[Send]");
  await app.waitFor("text:Read them all.");
  // A group longer than `openByDefault` draws as its summary row until it is opened.
  expect(app.shows("role:button[Hide steps]")).toBe(false);
  await app.press("role:button[Read 14 files]");
  await app.waitFor("role:button[Hide steps]");
  await app.press("role:button[Hide steps]");
  await app.waitFor("role:button[Read src/file0.ts]", { state: "gone" });
  expect(app.accessibility("role:button[Read 14 files]")?.expanded).toBe(false);
  expect(app.shows("role:button[Hide steps]")).toBe(false);
});

test("expanded command output scrolls inside its capped card", async () => {
  const cases = [
    { platform: "macos", wrapLines: false },
    { platform: "android", wrapLines: false },
    { platform: "android", wrapLines: true },
  ] as const;
  for (const { platform, wrapLines } of cases) {
    const app = await open("./fold.preview.tsx", { platform, height: 1200, storage: { preferences: JSON.stringify({ wrapLines }) } });
    await app.waitFor("label:Prompt");
    await app.type("label:Prompt", "/output");
    await app.press("role:button[Send]");
    await app.waitFor("role:button[print long output]");
    await app.press("role:button[print long output]");
    const box = "id:command-output-scroll";
    const output = "label:Command output";
    await app.waitFor(output);
    const viewport = app.layout(box);
    const before = app.layout(output);
    if (!viewport || !before) throw new Error("no output layout");
    expect(viewport.height).toBeLessThanOrEqual(240);
    expect(before.height).toBeGreaterThan(viewport.height);
    await app.scroll(box, 250);
    const after = app.layout(output);
    const stayed = app.layout(box);
    if (!after || !stayed) throw new Error("no scrolled output layout");
    expect(after.y).toBeLessThan(before.y);
    expect(stayed.y).toBe(viewport.y);
  }
});
