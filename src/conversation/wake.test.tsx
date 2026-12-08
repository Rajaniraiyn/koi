import { expect, open, test } from "nsh/test";
import { wakeHeading, wakeSpoken, wakeTitle } from "./wake";

test("a wake is titled by its runs and how they ended", () => {
  expect(wakeTitle([{ name: "Audit the migrations", status: "done" }])).toBe("Audit the migrations finished");
  expect(wakeTitle([{ name: "Lint", status: "failed" }])).toBe("Lint failed");
  expect(wakeTitle([{ name: "Lint", status: "stopped" }])).toBe("Lint stopped");
  expect(wakeTitle([{ name: "a", status: "done" }, { name: "b", status: "done" }, { name: "c", status: "done" }])).toBe("3 agents finished: a, b, c");
  expect(wakeTitle([{ name: "a", status: "failed" }, { name: "b", status: "failed" }])).toBe("2 agents failed: a, b");
  expect(wakeTitle([{ name: "a", status: "done" }, { name: "b", status: "failed" }])).toBe("2 agents ended: a, b");
  expect(wakeTitle([])).toBe("The agent continued on its own");
  expect(wakeHeading([{ name: "a", status: "done" }, { name: "b", status: "stopped" }])).toBe("2 agents ended");
});

test("the spoken label says what woke the agent", () => {
  expect(wakeSpoken([{ name: "Audit", status: "done" }])).toBe("Woken by Audit finishing");
  expect(wakeSpoken([{ name: "a", status: "done" }, { name: "b", status: "done" }, { name: "c", status: "done" }])).toBe("Woken by 3 agents finishing: a, b, c");
  expect(wakeSpoken([{ name: "a", status: "done" }, { name: "b", status: "failed" }])).toBe("Woken by 2 agents ending: a, b");
  expect(wakeSpoken([])).toBe("The agent continued on its own");
});

test("each autonomous reply gets a divider, its run opens its panel, and a run's failure shows live", async () => {
  const app = await open("./wake.preview.tsx", { platform: "macos", width: 1000, height: 1100 });
  await app.waitFor("text:Audit the migrations finished");
  await app.waitFor("text:Run the flaky suite failed");
  await app.waitFor("text:3 agents finished:");
  // The marker is no message of the transcript: its words do not show twice.
  expect(app.shows("label:Woken by Audit the migrations finishing")).toBe(true);
  expect(app.shows("label:Woken by 3 agents finishing: Check the types, Benchmark the parser, Lint the docs")).toBe(true);
  expect(app.count("text:Audit the migrations finished")).toBe(1);
  // A name opens that run's panel.
  await app.press("label:Woken by 3 agents finishing: Check the types, Benchmark the parser, Lint the docs >> role:button[Open Benchmark the parser]");
  await app.waitFor("text:Opened: bench");
  await app.press("label:Woken by Audit the migrations finishing >> role:button[Open Audit the migrations]");
  await app.waitFor("text:Opened: audit");
  // The run's record failing after the marker was written shows in the divider.
  await app.press("role:button[Fail the audit]");
  await app.waitFor("text:Audit the migrations failed");
  expect(app.shows("text:Audit the migrations finished")).toBe(false);
});
