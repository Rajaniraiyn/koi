import { expect, open, test } from "nsh/test";
import { wakeHeading, wakeSpoken, wakeTitle } from "./wake";

test("a wake is titled by its runs and how they ended", () => {
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Audit the migrations", status: "done" }] })).toBe("Audit the migrations finished");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Lint", status: "failed" }] })).toBe("Lint failed");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Lint", status: "stopped" }] })).toBe("Lint stopped");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "a", status: "done" }, { name: "b", status: "done" }, { name: "c", status: "done" }] })).toBe("a, b and 1 more finished");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "a", status: "failed" }, { name: "b", status: "failed" }] })).toBe("a and b failed");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "a", status: "done" }, { name: "b", status: "failed" }] })).toBe("a and b ended");
  expect(wakeTitle({ cause: "agent", runs: [] })).toBe("Agent acted on its own");
  expect(wakeTitle({ cause: "subagent", runs: [] })).toBe("Agent acted on its own");
  expect(wakeTitle({ cause: "compaction", runs: [] })).toBe("Conversation compacted");
  expect(wakeHeading([{ name: "a", status: "done" }, { name: "b", status: "stopped" }])).toBe("2 background agents ended");
});

test("the spoken label says what woke the agent", () => {
  expect(wakeSpoken({ cause: "subagent", runs: [{ name: "Audit", status: "done" }] })).toBe("Audit finishing");
  expect(wakeSpoken({ cause: "subagent", runs: [{ name: "a", status: "done" }, { name: "b", status: "done" }, { name: "c", status: "done" }] })).toBe("a, b and 1 more finishing");
  expect(wakeSpoken({ cause: "subagent", runs: [{ name: "a", status: "done" }, { name: "b", status: "failed" }] })).toBe("a and b ending");
  expect(wakeSpoken({ cause: "agent", runs: [] })).toBe("Agent acted on its own");
});

test("wake copy names runs, includes machine, and falls back only without names", () => {
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Build", status: "done", machine: "studio" }] })).toBe("Build on studio finished");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Build", status: "failed", machine: "studio" }] })).toBe("Build on studio failed");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Build", status: "unreachable", machine: "studio" }] })).toBe("Build on studio lost connection");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "", status: "done" }] })).toBe("Background agent finished");
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "", status: "done" }, { name: "Lint", status: "done" }] })).toBe("Background agent and Lint finished");
  // no generic "subagent continued on its own" when title exists
  expect(wakeTitle({ cause: "subagent", runs: [{ name: "Audit", status: "done" }] })).not.toContain("on its own");
  expect(wakeSpoken({ cause: "subagent", runs: [{ name: "Audit", status: "done" }] })).not.toContain("on its own");
});

const list = "label:Agents that woke the turn";

test("each autonomous reply gets a divider, its run opens its panel, and a run's failure shows live", async () => {
  const app = await open("./wake.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:Audit the migrations finished");
  await app.waitFor("text:Run the flaky suite failed");
  await app.waitFor("text:Check the types, Benchmark the parser and 1 more finished");
  // The marker is no message of the transcript: its words do not show twice.
  expect(app.shows("label:Audit the migrations finishing")).toBe(true);
  expect(app.shows("label:Check the types, Benchmark the parser and 1 more finishing")).toBe(true);
  expect(app.count("text:Audit the migrations finished")).toBe(1);
  // A name opens that run's panel.
  const three = "role:button[Check the types, Benchmark the parser and 1 more finishing]";
  expect(app.shows(`${list} >> role:button[Open Benchmark the parser]`)).toBe(false);
  await app.press(three);
  await app.press(`${list} >> role:button[Open Benchmark the parser]`);
  await app.waitFor("text:Opened: bench");
  await app.press("label:Audit the migrations finishing >> role:button[Open Audit the migrations]");
  await app.waitFor("text:Opened: audit");
  // The run's record failing after the marker was written shows in the divider.
  await app.press("role:button[Fail the audit]");
  await app.waitFor("text:Audit the migrations failed");
  expect(app.shows("text:Audit the migrations finished")).toBe(false);
});

const long = "Reconcile the generated API client against the OpenAPI schema in packages/contracts and report every drifted endpoint";
const shards = Array.from({ length: 10 }, (_, n) => ({
  name: n === 3 ? long : `Shard ${n + 1} of the integration suite`,
  status: n % 4 === 1 ? ("failed" as const) : n % 4 === 3 ? ("stopped" as const) : ("done" as const),
}));
const ten = `role:button[${wakeSpoken({ cause: "subagent", runs: shards })}]`;

for (const width of [320, 360, 480, 1000]) {
  test(`ten agents of mixed endings are one line, then a row each, at ${width} pt`, async () => {
    const app = await open("./wake.preview.tsx", { platform: "android", width, height: 1400 });
    await app.waitFor("text:Seven shards ended cleanly; three need a look.");
    const summary = app.layout(ten);
    expect(summary).not.toBeNull();
    // One line: no taller than a row, and inside the window.
    expect(summary?.height ?? 0).toBeLessThan(60);
    expect((summary?.x ?? 0) + (summary?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(app.shows(`${list} >> role:button[Open Shard 2 of the integration suite]`)).toBe(false);
    await app.press(ten);
    for (const { name } of shards) await app.waitFor(`${list} >> role:button[Open ${name}]`);
    for (const { name } of shards) {
      const at = app.layout(`${list} >> role:button[Open ${name}]`);
      expect(at?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(width);
      // A finger's row is a full target, however long its name.
      expect(at?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
}

test("a long single name truncates inside a narrow pane", async () => {
  const app = await open("./wake.preview.tsx", { platform: "android", width: 320, height: 1400 });
  await app.waitFor("text:The client matches the schema.");
  const at = app.layout("role:button[Open Reconcile the generated API client against the OpenAPI schema in packages/contracts and report every drifted endpoint]");
  expect(at).not.toBeNull();
  expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(320);
  expect(at?.height ?? 0).toBeLessThan(60);
});

test("a divider's summary says whether it is expanded", async () => {
  const app = await open("./wake.preview.tsx", { platform: "macos", width: 700, height: 1100 });
  await app.waitFor("text:Check the types, Benchmark the parser and 1 more finished");
  const three = "role:button[Check the types, Benchmark the parser and 1 more finishing]";
  await app.press(three);
  await app.waitFor(`${list} >> role:button[Open Lint the docs]`);
  await app.press(three);
  await app.waitFor(`${list} >> role:button[Open Lint the docs]`, { state: "gone" });
});

test("a run the conversation does not hold is the marker's snapshot and says so; one it holds does not", async () => {
  const app = await open("./wake.preview.tsx", { platform: "macos", width: 1000, height: 1400 });
  await app.waitFor("text:Seven shards ended cleanly; three need a look.");
  // The single run of the long name has no record among the replies: its line is the marker's, said as such.
  expect(app.shows(`label:${long} finishing >> text:/as it ended/`)).toBe(true);
  expect(app.shows("label:Audit the migrations finishing >> text:/as it ended/")).toBe(false);
  await app.press(ten);
  await app.waitFor(`${list} >> role:button[Open Shard 8 of the integration suite]`);
  // Of the ten, the two stopped shards have no record loaded; the other eight are read live, as their cards are.
  expect(app.count(`${list} >> text:/as it ended/`)).toBe(2);
  expect(app.shows(`${list} >> role:button[Open Shard 2 of the integration suite] >> text:Failed`)).toBe(true);
});
