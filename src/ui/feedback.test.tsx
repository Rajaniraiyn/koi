// Feedback beyond motion: which haptic, trackpad haptic, sound or attention request each event plays, on which channel,
// and the waiting phases.
import { expect, open, test } from "nsh/test";
import { channelOf, effectsOf, type Situation } from "./feedback";

/** An iPhone under a finger, haptics by default. */
const phone: Situation = { haptics: true, attention: false, feedback: "haptics", choice: "haptics", active: true, keyboard: false, finger: true, watching: true, reduceMotion: false, sounds: false, wanted: true };
/** A Linux or Windows desktop: no haptics, no interface sounds until chosen. */
const desktop: Situation = { ...phone, haptics: false, attention: true, feedback: "sounds", finger: false };
/** A Mac under the pointer: the trackpad's haptics by default. */
const mac: Situation = { ...desktop, feedback: "trackpad" };
/** Android: the system's own haptics and click, under its own settings. */
const android: Situation = { ...phone, feedback: "system" };

test("in-app events play a haptic under the finger, in front, and nothing on a desktop", () => {
  expect(effectsOf("pressed", phone)).toEqual([{ kind: "impact", style: "soft" }]);
  expect(effectsOf("sent", phone)).toEqual([{ kind: "impact", style: "light" }]);
  expect(effectsOf("selectionChanged", phone)).toEqual([{ kind: "selection" }]);
  expect(effectsOf("detentChanged", phone)).toEqual([{ kind: "selection" }]);
  expect(effectsOf("longPressed", phone)).toEqual([{ kind: "impact", style: "medium" }]);
  expect(effectsOf("approvalAllowed", phone)).toEqual([{ kind: "notification", outcome: "success" }]);
  expect(effectsOf("approvalDenied", phone)).toEqual([{ kind: "impact", style: "light" }]);
  // A sheet's opening is its motion: no haptic.
  expect(effectsOf("sheetOpened", phone)).toEqual([]);
  for (const event of ["pressed", "sent", "selectionChanged", "drawerThreshold", "longPressed", "approvalAllowed", "approvalDenied"] as const) {
    expect(effectsOf(event, desktop)).toEqual([]);
    // In the background, or from the keyboard (a key held repeats), nothing plays.
    expect(effectsOf(event, { ...phone, active: false })).toEqual([]);
    expect(effectsOf(event, { ...phone, keyboard: true })).toEqual([]);
  }
  // An iPad's trackpad has no haptics.
  expect(effectsOf("selectionChanged", { ...phone, finger: false })).toEqual([]);
});

test("a Mac's trackpad taps where AppKit's do, under the pointer only, never for a plain click or the keyboard", () => {
  expect(channelOf(mac)).toBe("trackpad");
  expect(effectsOf("toggledOn", mac)).toEqual([{ kind: "trackpad", pattern: "generic" }]);
  expect(effectsOf("selectionChanged", mac)).toEqual([{ kind: "trackpad", pattern: "generic" }]);
  expect(effectsOf("snapped", mac)).toEqual([{ kind: "trackpad", pattern: "alignment" }]);
  expect(effectsOf("drawerThreshold", mac)).toEqual([{ kind: "trackpad", pattern: "alignment" }]);
  expect(effectsOf("longPressed", mac)).toEqual([{ kind: "trackpad", pattern: "levelChange" }]);
  // The trackpad's own click is a press's; a send is a press.
  expect(effectsOf("pressed", mac)).toEqual([]);
  expect(effectsOf("sent", mac)).toEqual([]);
  expect(effectsOf("toggledOn", { ...mac, keyboard: true })).toEqual([]);
  expect(effectsOf("toggledOn", { ...mac, choice: "off" })).toEqual([]);
});

test("one channel per gesture: sounds instead of haptics once chosen, nothing until chosen where there are no haptics", () => {
  const sounds: Situation = { ...desktop, choice: "sounds" };
  expect(channelOf(desktop)).toBeUndefined();
  expect(effectsOf("pressed", sounds)).toEqual([{ kind: "sound", clip: "tap", rate: 1 }]);
  expect(effectsOf("toggledOn", sounds)).toEqual([{ kind: "sound", clip: "toggle", rate: 1 }]);
  // Off a little lower, a choice a little higher: one clip, varied by rate.
  expect(effectsOf("toggledOff", sounds)).toEqual([{ kind: "sound", clip: "toggle", rate: 0.89 }]);
  expect(effectsOf("selectionChanged", sounds)).toEqual([{ kind: "sound", clip: "toggle", rate: 1.12 }]);
  expect(effectsOf("sheetClosed", sounds)).toEqual([{ kind: "sound", clip: "sheet", rate: 0.84 }]);
  expect(effectsOf("turnFailed", sounds)).toEqual([{ kind: "sound", clip: "error", rate: 1 }]);
  // A phone that chose sounds plays no haptic with them; one that chose nothing plays nothing.
  expect(effectsOf("sent", { ...phone, choice: "sounds" })).toEqual([{ kind: "sound", clip: "send", rate: 1 }]);
  expect(effectsOf("sent", { ...phone, choice: "off" })).toEqual([]);
  expect(effectsOf("turnFailed", { ...phone, choice: "off" })).toEqual([]);
  expect(effectsOf("toggledOn", { ...mac, choice: "sounds" })).toEqual([{ kind: "sound", clip: "toggle", rate: 1 }]);
});

test("Android plays its own haptic and click, as its controls do, whatever Koi's choice", () => {
  for (const choice of ["haptics", "sounds", "off"] as const) {
    expect(effectsOf("pressed", { ...android, choice })).toEqual([{ kind: "impact", style: "soft" }, { kind: "click" }]);
  }
  expect(effectsOf("toggledOff", android)).toEqual([{ kind: "selection" }, { kind: "click" }]);
  expect(effectsOf("snapped", android)).toEqual([{ kind: "selection" }]);
  // Nothing for a sheet, as its own apps; the error is the haptic's.
  expect(effectsOf("sheetOpened", android)).toEqual([]);
  expect(effectsOf("turnFailed", android)).toEqual([{ kind: "notification", outcome: "error" }]);
  expect(effectsOf("pressed", { ...android, keyboard: true })).toEqual([]);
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
  const on: Situation = { ...desktop, sounds: true };
  expect(effectsOf("turnFinished", on)).toEqual([]);
  expect(effectsOf("turnFinished", { ...on, watching: false })).toEqual([{ kind: "sound", clip: "finished", rate: 1 }]);
  expect(effectsOf("approvalNeeded", { ...on, active: false, watching: false })).toEqual([{ kind: "attention" }, { kind: "sound", clip: "needsYou", rate: 1 }]);
  expect(effectsOf("turnFailed", { ...on, watching: false })).toEqual([{ kind: "sound", clip: "needsYou", rate: 1 }]);
  expect(effectsOf("turnFinished", { ...desktop, watching: false })).toEqual([]);
  // No alert sound for a UI event.
  expect(effectsOf("selectionChanged", { ...on, watching: false })).toEqual([]);
});

// On Windows, whose switch is Koi's own. Interface sounds are parked (`interfaceSounds` in feedback.ts): a stored Sounds
// choice plays nothing, so a press, a switch and a send stay silent.
test("Interface sounds are parked: a stored Sounds choice plays nothing", async () => {
  const app = await open("./feedback.preview.tsx", { platform: "windows" });
  const plays = () => app.audio().filter((call) => call.command === "play");
  await app.press("role:button[Choose sounds]");
  await app.waitUntil(() => JSON.parse(app.storage().preferences ?? "{}").interfaceFeedback === "sounds");
  await app.press("label:A switch");
  await app.press("role:button[Plain press]");
  await app.press("role:button[Send it]");
  await app.wait(200);
  expect(plays()).toEqual([]);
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
