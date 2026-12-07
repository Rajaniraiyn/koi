import { expect, open, test } from "nsh/test";
import { previewOf, ticksOf, wheelStep } from "./turn-rail";

test("a few turns get a tick each; more than the rail holds share ticks, every turn in one", () => {
  expect(ticksOf(4, 400)).toEqual([0, 1, 2, 3].map((at) => ({ first: at, last: at })));
  const shared = ticksOf(60, 120);
  expect(shared).toHaveLength(20);
  expect(shared[0].first).toBe(0);
  expect(shared.at(-1)?.last).toBe(59);
  for (let at = 1; at < shared.length; at++) expect(shared[at].first).toBe(shared[at - 1].last + 1);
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

test("a press on a tick jumps to its turn, and Mod+Alt+Up and Down step", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "macos", width: 900, height: 600 });
  await app.waitFor("text:Few: turn 4 of 4");
  await app.press("label:Jump to prompt 2: Why does the sidebar flicker when it opens? It only happens on Linux.");
  await app.waitFor("text:Few: turn 2 of 4");
  // The newest rail has the keys (here the many turns'): each step goes on from the last.
  await app.keyboard.press("mod+alt+up");
  await app.keyboard.press("mod+alt+up");
  await app.waitFor("text:Many: turn 58 of 60");
  await app.keyboard.press("mod+alt+down");
  await app.waitFor("text:Many: turn 59 of 60");
});

test("resting on a tick shows its prompt; a shared tick says how many more it stands for", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "macos", width: 900, height: 600 });
  await app.hover("label:Jump to prompt 1: Fix the failing build on main");
  await app.waitFor("text:Fix the failing build on main");
  // The short pane's 60 turns share ticks: the last tick stands for its run's current turn, 60.
  await app.hover("label:Jump to prompt 60: Prompt 60: Rename koi-host to host everywhere");
  await app.waitFor("text:Prompt 60: Rename koi-host to host everywhere");
  await app.waitFor("text:and 2 more prompts");
});

test("a tick takes the keyboard's focus and jumps on Enter and Space", async () => {
  const app = await open("./turn-rail.preview.tsx", { platform: "linux", width: 900, height: 600 });
  await app.waitFor("text:Few: turn 4 of 4");
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  await app.waitFor("text:Few: turn 1 of 4");
  await app.keyboard.press("tab");
  await app.keyboard.press("space");
  await app.waitFor("text:Few: turn 2 of 4");
});
