import { expect, open, test } from "nsh/test";

// The usage page's chart shows one day under the pointer; "Values by day" (a `Reveal`) is every day, for a finger, a
// keyboard and a screen reader, and reads in the surface's ink in either scheme.
const preview = "./settings.preview.tsx";
const params = { usage: true };

for (const colorScheme of ["light", "dark"] as const)
  test(`${colorScheme}: the usage page's values by day open on a desktop, with their text readable`, async () => {
    const app = await open(preview, { platform: "linux", width: 1000, height: 800, colorScheme, host: { params } });
    await app.press("role:button[Usage]");
    await app.waitFor("label:Daily tokens");
    await app.press("label:Daily tokens by day");
    await app.waitFor("text:Daily tokens");
    const ink = colorScheme === "dark" ? "#ececefff" : "#1c1c1fff";
    expect(app.spanStyle("text:Daily tokens").color).toBe(ink);
    expect(app.spanStyle("text:0 tokens >> nth=0").color).toBe(ink);
    expect(app.spanStyle("text:Total tokens").color).not.toBe("#000000ff");
    await app.keyboard.press("escape");
    await app.waitFor("text:Daily tokens", { state: "gone" });
  });

test("a phone opens the same values in a sheet", async () => {
  const app = await open(preview, { platform: "linux", width: 390, height: 800, colorScheme: "dark", host: { params } });
  await app.press("role:button[Usage]");
  await app.waitFor("label:Daily tokens");
  await app.press("label:Daily tokens by day");
  await app.waitFor("label:Daily tokens by day details sheet height");
  expect(app.shows("text:0 tokens >> nth=0")).toBe(true);
  expect(app.spanStyle("text:0 tokens >> nth=0").color).toBe("#ececefff");
  await app.back();
  await app.waitFor("label:Daily tokens by day details sheet height", { state: "gone" });
});

// Several machines: All machines first, summing those that answer and listing the rest as not included, with why.
const machines = "./usage.preview.tsx";

test("all machines sum the machines that answer and list the rest as not included", async () => {
  const app = await open(machines, { platform: "linux", width: 1000, height: 1400 });
  await app.waitFor("label:Daily tokens");
  expect(app.shows("label:Usage machine >> text:All machines")).toBe(true);
  await app.waitFor("text:19,000");
  expect(app.shows("text:Codex on Studio")).toBe(true);
  expect(app.shows("text:Codex on Laptop")).toBe(true);
  expect(app.shows("text:Not included · Offline: Connection refused")).toBe(true);
  expect(app.shows("text:Not included · Runs a version of Koi without usage reports")).toBe(true);
  // One machine alone: its own usage, with no share of the others.
  await app.press("label:Usage machine");
  await app.press("role:option[Studio]");
  await app.waitFor("text:By machine", { state: "gone" });
  await app.waitFor("text:12,000");
  expect(app.shows("text:19,000")).toBe(false);
  expect(app.shows("role:option[Mini]")).toBe(false);
  await app.press("label:Usage machine");
  await app.press("role:option[All machines]");
  await app.waitFor("text:19,000");
});

test("a phone stacks the same machines' shares", async () => {
  const app = await open(machines, { platform: "android", width: 390, height: 1600 });
  await app.waitFor("text:By machine");
  await app.waitFor("text:Not included · Offline: Connection refused");
});
