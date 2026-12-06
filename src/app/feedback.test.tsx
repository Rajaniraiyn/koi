// Feedback beyond motion: which haptic, attention request or sound each event plays, and the waiting phases.
import { expect, open, test } from "nsh/test";
import { effectsOf, type Situation } from "./feedback";

const phone: Situation = { haptics: true, attention: false, active: true, watching: true, reduceMotion: false, sounds: false, wanted: true };
const desktop: Situation = { ...phone, haptics: false, attention: true };

test("in-app events play a haptic under the finger, in front, and nothing on a desktop", () => {
  expect(effectsOf("sent", phone)).toEqual([{ kind: "impact", style: "light" }]);
  expect(effectsOf("selectionChanged", phone)).toEqual([{ kind: "selection" }]);
  expect(effectsOf("longPressed", phone)).toEqual([{ kind: "impact", style: "medium" }]);
  expect(effectsOf("approvalAllowed", phone)).toEqual([{ kind: "notification", outcome: "success" }]);
  expect(effectsOf("approvalDenied", phone)).toEqual([{ kind: "impact", style: "light" }]);
  for (const event of ["sent", "selectionChanged", "drawerThreshold", "longPressed", "approvalAllowed", "approvalDenied"] as const) {
    expect(effectsOf(event, desktop)).toEqual([]);
    // In the background nothing buzzes.
    expect(effectsOf(event, { ...phone, active: false })).toEqual([]);
  }
});

test("reduced motion drops the drawer's threshold tick and the Dock's bounce, not the rest", () => {
  expect(effectsOf("drawerThreshold", phone)).toEqual([{ kind: "selection" }]);
  expect(effectsOf("drawerThreshold", { ...phone, reduceMotion: true })).toEqual([]);
  const away = { ...desktop, active: false, watching: false };
  expect(effectsOf("turnFinished", away)).toEqual([{ kind: "attention" }]);
  expect(effectsOf("turnFinished", { ...away, reduceMotion: true })).toEqual([]);
  expect(effectsOf("selectionChanged", { ...phone, reduceMotion: true })).toEqual([{ kind: "selection" }]);
});

test("a session's events ask for attention only while Koi is not in front, and follow the notify setting", () => {
  const away = { ...desktop, active: false, watching: false };
  expect(effectsOf("approvalNeeded", away)).toEqual([{ kind: "attention" }]);
  expect(effectsOf("approvalNeeded", desktop)).toEqual([]);
  expect(effectsOf("approvalNeeded", { ...away, wanted: false })).toEqual([]);
  // A phone in front: the approval's warning; a finished turn you watch adds nothing.
  expect(effectsOf("approvalNeeded", { ...phone, watching: false })).toEqual([{ kind: "notification", outcome: "warning" }]);
  expect(effectsOf("turnFinished", phone)).toEqual([]);
});

test("a failed turn you watch plays the error haptic whatever the notify setting; out of sight it is the setting's", () => {
  expect(effectsOf("turnFailed", { ...phone, wanted: false })).toEqual([{ kind: "notification", outcome: "error" }]);
  expect(effectsOf("turnFailed", { ...desktop, active: false, watching: false })).toEqual([{ kind: "attention" }]);
  expect(effectsOf("turnFailed", { ...desktop, active: false, watching: false, wanted: false })).toEqual([]);
});

test("sounds play only when switched on, and only out of sight", () => {
  const on = { ...desktop, sounds: true };
  expect(effectsOf("turnFinished", on)).toEqual([]);
  expect(effectsOf("turnFinished", { ...on, watching: false })).toEqual([{ kind: "sound", clip: "finished" }]);
  expect(effectsOf("approvalNeeded", { ...on, active: false, watching: false })).toEqual([{ kind: "attention" }, { kind: "sound", clip: "needsYou" }]);
  expect(effectsOf("turnFailed", { ...on, watching: false })).toEqual([{ kind: "sound", clip: "needsYou" }]);
  expect(effectsOf("turnFinished", { ...desktop, watching: false })).toEqual([]);
  // No sound for a UI event.
  expect(effectsOf("selectionChanged", { ...on, watching: false })).toEqual([]);
});

test("Sounds is off by default; switched on, a session finished out of sight plays its clip quietly", async () => {
  const app = await open("./feedback.preview.tsx", { platform: "macos" });
  await app.press("role:button[Finished out of sight]");
  await app.wait(50);
  expect(app.audio().filter((call) => call.command === "play")).toEqual([]);
  await app.press("role:button[Sounds]");
  await app.waitFor("text:Sounds: on");
  // Kept with the preferences.
  expect(JSON.parse(app.storage().preferences ?? "{}").sounds).toBe(true);
  await app.waitUntil(() => app.audio().filter((call) => call.command === "load").length === 2);
  await app.press("role:button[Finished on screen]");
  await app.wait(50);
  expect(app.audio().filter((call) => call.command === "play")).toEqual([]);
  await app.press("role:button[Finished out of sight]");
  await app.waitUntil(() => app.audio().some((call) => call.command === "play"));
  const plays = app.audio().filter((call) => call.command === "play");
  expect(plays).toHaveLength(1);
  expect(plays[0].src).toMatch(/finished\.wav$/);
  expect(plays[0].volume).toBeLessThan(1);
  await app.press("role:button[Failed out of sight]");
  await app.waitUntil(() => app.audio().some((call) => call.command === "play" && /needs-you\.wav$/.test(call.src)));
});

test("a wait draws nothing under 150 ms, holds its placeholder 300 ms, and grows slow at 3 s and late at 15 s", async () => {
  const app = await open("./feedback.preview.tsx", { platform: "macos", clock: {} });
  const clock = app.clock;
  if (!clock) throw new Error("no clock");
  // An answer inside the quiet time: nothing was ever drawn.
  await app.press("role:button[Wait]");
  expect(app.shows("text:Phase: quiet")).toBe(true);
  await clock.runFor(100);
  await app.press("role:button[Wait]");
  expect(app.shows("text:Phase: idle")).toBe(true);
  // A longer one: shown at 150 ms, and held 300 ms after it was drawn though the answer came at once.
  await app.press("role:button[Wait]");
  await clock.runFor(160);
  expect(app.shows("text:Phase: shown")).toBe(true);
  await app.press("role:button[Wait]");
  await clock.runFor(200);
  expect(app.shows("text:Phase: shown")).toBe(true);
  await clock.runFor(150);
  expect(app.shows("text:Phase: idle")).toBe(true);
  // Slow, then late, with Try again; the title never moves as the wait grows.
  await app.press("role:button[Wait]");
  await clock.runFor(200);
  const title = () => app.layout("id:waiting >> text:Opening…")?.y;
  const first = title();
  await clock.runFor(2_900);
  expect(app.shows("text:Phase: slow")).toBe(true);
  expect(app.shows("text:Taking longer than usual…")).toBe(true);
  expect(title()).toBe(first);
  await clock.runFor(12_000);
  expect(app.shows("text:Phase: late")).toBe(true);
  expect(title()).toBe(first);
  // Try again (here: the answer) ends a wait held long past `hold` at once.
  await app.press("id:waiting >> role:button[Try again]");
  expect(app.shows("text:Phase: idle")).toBe(true);
});
