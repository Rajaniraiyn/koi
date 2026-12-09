// Feedback beyond motion: the one module that decides which haptic, sound or attention request an event plays. A call
// site names what happened (`feedback.pressed()`, `feedback.approvalNeeded(...)`) and never which effect plays, so
// every rule is here and nowhere else.
//
// Interface feedback (a press, a toggle, a choice, a send, a sheet, a snap, a held item) takes one channel per gesture,
// the right one for the device and the input in use (`channelOf`):
// - Android (OS convention `pressFeedback: "system"`): its own haptics and its own click (koi-feedback), each under its
//   own system setting (Touch feedback, Touch sounds), as its own controls; Koi offers no setting over them.
// - iOS (`haptics`), under a finger: UIKit's feedback generators (nsh/mobile `Haptics`), which follow System Haptics;
//   the default. UIKit's controls click nothing, so sounds are an opt-in instead of the haptics.
// - macOS (`trackpad`), under the pointer: the Force Touch trackpad's own haptics (`NSHapticFeedbackManager` through
//   koi-feedback, which also honours "Force Click and haptic feedback"), only where AppKit plays them: a toggle, a
//   choice, an edge that snaps, a drag past its threshold, a press held to its second stage. A plain click has the
//   trackpad's own; a mouse plays nothing. The default; sounds are the opt-in instead.
// - Windows, Linux, the web (`sounds`): no haptics Koi can reach (Windows' `InputHapticsManager` needs a newer SDK than
//   Koi builds with), and no OS sound for an app's controls, so nothing until Settings turns Interface sounds on: five
//   clips under 60 ms, quieter than the alerts.
// What the keyboard does plays nothing (a key held repeats; no finger is there), and nothing plays on hover, per
// keystroke, while scrolling or as a reply streams: feedback that repeats while the user works soon reads as noise (nsh's
// design guides, "Sound"). The effects a handler asks for land together (its effects run as it writes), so they wait
// for its end and the most telling gesture plays (a Send button's send over its press), never closer than `spacing`
// to the last.
//
// Out-of-sight feedback (an approval needed, a turn that ended) follows the user's notify setting: attention (platform
// class `systemWindows`: the Dock's bounce or the taskbar's flash, never `critical`) only while Koi is not in front, the
// alert sounds (Settings › General › Play sounds) only while Koi is not in front or the session is off screen, and a
// haptic only in front. Every sound is mixed as ambient audio on iOS, so its silent switch mutes them; a muted device
// plays silence (nsh `Sound`). Reduced motion drops what accompanies motion: the drawer's threshold tick (the drawer
// then appears at once, with no drag to mark) and the Dock's bounce.
//
// It also holds the waiting thresholds every loading state shows by (`waitPhase`, by `waits` in `src/ui/motion.ts`).
import { type Accessor, cleanup, effect, inputModality, lifecycle, reduceMotion, signal, Sound, untracked } from "nsh";
import { Window } from "nsh/desktop";
import { SystemFeedback, type TrackpadPattern } from "koi-feedback";
import { Haptics, type HapticImpact, type HapticNotification } from "nsh/mobile";
import errorClip from "../assets/sounds/error.wav";
import finishedClip from "../assets/sounds/finished.wav";
import needsYouClip from "../assets/sounds/needs-you.wav";
import sendClip from "../assets/sounds/send.wav";
import sheetClip from "../assets/sounds/sheet.wav";
import tapClip from "../assets/sounds/tap.wav";
import toggleClip from "../assets/sounds/toggle.wav";
import { pointer } from "../lib/input";
import { cells, conventions, haptics, systemWindows } from "../lib/traits";
import { interfaceFeedback, type InterfaceFeedback, notifyOn, sounds } from "../theme/preferences";
import { waits } from "./motion";

/** The alerts (a turn that finished; a session that needs you) and the interface palette. */
type Clip = "finished" | "needsYou" | "tap" | "toggle" | "send" | "sheet" | "error";

type Effect =
  | { kind: "selection" }
  | { kind: "impact"; style: HapticImpact }
  | { kind: "notification"; outcome: HapticNotification }
  /** The Force Touch trackpad's haptic (macOS). */
  | { kind: "trackpad"; pattern: TrackpadPattern }
  /** One of Koi's clips; `rate` varies it (a switch turning off a little lower) before another file would. */
  | { kind: "sound"; clip: Clip; rate: number }
  /** The OS's own touch sound (Android's click). */
  | { kind: "click" }
  | { kind: "attention" };

/** The channel interface feedback takes. */
type Channel = "system" | "haptics" | "trackpad" | "sounds";

const tick: Effect = { kind: "selection" };
const impact = (style: HapticImpact): Effect => ({ kind: "impact", style });
const pad = (pattern: TrackpadPattern): Effect => ({ kind: "trackpad", pattern });
const clip = (name: Clip, rate = 1): Effect => ({ kind: "sound", clip: name, rate });
const click: Effect = { kind: "click" };

/**
 * Each gesture's cue on each channel (none where a channel has nothing: a sheet on Android, a send on a trackpad), and
 * its weight: of the gestures one handler tells, the heaviest plays.
 */
const gestures = {
  pressed: { weight: 0, system: [impact("soft"), click], haptics: [impact("soft")], sounds: [clip("tap")] },
  toggledOn: { weight: 1, system: [tick, click], haptics: [impact("light")], trackpad: [pad("generic")], sounds: [clip("toggle")] },
  // Off a little lower: one clip, varied by rate.
  toggledOff: { weight: 1, system: [tick, click], haptics: [impact("light")], trackpad: [pad("generic")], sounds: [clip("toggle", 0.89)] },
  // A choice is a state switched: the toggle's material, a little higher.
  selectionChanged: { weight: 1, system: [tick, click], haptics: [tick], trackpad: [pad("generic")], sounds: [clip("toggle", 1.12)] },
  detentChanged: { weight: 1, system: [tick], haptics: [tick], trackpad: [pad("alignment")] },
  sheetOpened: { weight: 2, sounds: [clip("sheet")] },
  sheetClosed: { weight: 2, sounds: [clip("sheet", 0.84)] },
  snapped: { weight: 2, system: [tick], haptics: [tick], trackpad: [pad("alignment")] },
  drawerThreshold: { weight: 2, system: [tick], haptics: [tick], trackpad: [pad("alignment")] },
  longPressed: { weight: 3, system: [impact("medium")], haptics: [impact("medium")], trackpad: [pad("levelChange")] },
  approvalAllowed: { weight: 3, system: [{ kind: "notification", outcome: "success" }, click], haptics: [{ kind: "notification", outcome: "success" }], sounds: [clip("tap")] },
  // A refusal is not a failure: a light tap, not the error haptic.
  approvalDenied: { weight: 3, system: [impact("light"), click], haptics: [impact("light")], sounds: [clip("tap")] },
  sent: { weight: 4, system: [impact("light"), click], haptics: [impact("light")], sounds: [clip("send")] },
} satisfies Record<string, { weight: number } & Partial<Record<Channel, Effect[]>>>;
type Gesture = keyof typeof gestures;
type Session = "approvalNeeded" | "turnFinished" | "turnFailed";
/** What happened, as a call site names it. */
type FeedbackEvent = Gesture | Session;

/** Where the user is when it happens. */
export interface Situation {
  /** The device has haptics under the finger (platform class). */
  haptics: boolean;
  /** The OS has windows that ask for attention (platform class). */
  attention: boolean;
  /** Which interface feedback the OS has (OS convention `pressFeedback`). */
  feedback: Channel;
  /** The user's choice of it (Settings › General › Interface feedback); Android's is the system's. */
  choice: InterfaceFeedback;
  /** Koi is the app in front (`lifecycle() === "active"`). */
  active: boolean;
  /** The keyboard caused it (`inputModality`), not a finger or a pointer. */
  keyboard: boolean;
  /** A finger is the pointer in use (`input.pointer`). */
  finger: boolean;
  /** The session it is about is on screen, in the app in front. */
  watching: boolean;
  /** The user asked for less motion. */
  reduceMotion: boolean;
  /** The user switched alert sounds on. */
  sounds: boolean;
  /** The user's notify setting for this event (Settings › General › Notifications); in-app feedback ignores it. */
  wanted: boolean;
}

/** The channel interface feedback takes in `situation`: the OS's own on Android; elsewhere the user's choice, haptics
 * only under the input that has them (a finger on a phone, the pointer on a Mac's trackpad); none in the background. */
export function channelOf(situation: Situation): Channel | undefined {
  if (!situation.active) return undefined;
  if (situation.feedback === "system") return "system";
  if (situation.choice === "sounds") return "sounds";
  if (situation.choice === "off") return undefined;
  if (situation.feedback === "haptics") return situation.finger ? "haptics" : undefined;
  if (situation.feedback === "trackpad") return situation.finger ? undefined : "trackpad";
  return undefined;
}

/**
 * The effects of `event` in `situation`: every rule of the module, as a pure function the tests read.
 * - A gesture plays its cue on its channel, and nothing for the keyboard.
 * - Out-of-sight feedback follows the notify setting: a haptic only in front (a buzz from the background says nothing
 *   the notification does not), attention only while Koi is not in front, a sound only while Koi is not in front or
 *   the session is off screen.
 */
export function effectsOf(event: FeedbackEvent, situation: Situation): Effect[] {
  const away = !situation.active;
  const unseen = away || !situation.watching;
  const attention: Effect[] = situation.attention && away && !situation.reduceMotion ? [{ kind: "attention" }] : [];
  const alert = (name: Clip): Effect[] => (situation.sounds && unseen ? [clip(name)] : []);
  const inFront = (effect: Effect): Effect[] => (situation.haptics && situation.active ? [effect] : []);
  switch (event) {
    case "approvalNeeded":
      if (!situation.wanted) return [];
      return [...inFront({ kind: "notification", outcome: "warning" }), ...attention, ...alert("needsYou")];
    case "turnFinished":
      // Watched, the reply's end is on screen: nothing to add.
      if (!situation.wanted) return [];
      return [...attention, ...alert("finished")];
    case "turnFailed": {
      // Watched, the error shows where you look, with the error on the interface's channel (no key caused it);
      // unwatched it is the notify setting's.
      if (situation.watching && situation.active) {
        const channel = channelOf(situation);
        if (channel === "sounds") return [clip("error")];
        return channel === "system" || channel === "haptics" ? [{ kind: "notification", outcome: "error" }] : [];
      }
      if (!situation.wanted) return [];
      return [...attention, ...alert("needsYou")];
    }
  }
  if (event === "drawerThreshold" && situation.reduceMotion) return [];
  const channel = situation.keyboard ? undefined : channelOf(situation);
  const cues: Partial<Record<Channel, Effect[]>> = gestures[event];
  return (channel && cues[channel]) || [];
}

// Sound: each set loaded once, when its setting is first on, and kept.

const sources: Record<Clip, string> = {
  finished: finishedClip,
  needsYou: needsYouClip,
  tap: tapClip,
  toggle: toggleClip,
  send: sendClip,
  sheet: sheetClip,
  error: errorClip,
};
const alerts: Clip[] = ["finished", "needsYou"];
const palette: Clip[] = ["tap", "toggle", "send", "sheet", "error"];
/** Quiet: the alerts under the system's own, the palette under the alerts. */
const volumeOf = (name: Clip) => (alerts.includes(name) ? 0.5 : 0.3);
/** Whether this platform plays sound: unknown until asked, `false` in a terminal. */
const soundAvailable = signal<boolean | undefined>(cells ? false : undefined);
/** Whether Settings offers alert sounds: unless the platform is known to play none (so the row never appears late). */
export const offersSounds = () => soundAvailable() !== false;

/** A choice of interface feedback, as Settings offers it. */
export interface FeedbackChoice {
  id: InterfaceFeedback;
  label: string;
  /** What it does, for the row's detail. */
  detail: string;
}
/** The OS's haptics, by the name the user knows them by. */
const hapticChoices: Partial<Record<Channel, FeedbackChoice>> = {
  haptics: { id: "haptics", label: "Haptics", detail: "A light tap under your finger as you press, switch, choose and send." },
  trackpad: { id: "haptics", label: "Trackpad", detail: "A tap of the Force Touch trackpad as you switch, choose and snap an edge." },
};
/** Interface sounds are parked, not gone: on Linux, NSH 0.9's mixer changes GStreamer state on the UI thread and can
 * deadlock with PipeWire's sink, freezing the app (upstream ledger: "Linux: a sound can freeze the app"). Until NSH
 * plays sounds off the UI thread, Settings does not offer them and a stored choice plays nothing. Alert sounds stay:
 * they are opt-in and rare. */
const interfaceSounds = false;
/** The user's interface feedback, a parked Sounds choice read as off. */
function chosenFeedback(): InterfaceFeedback {
  const choice = untracked(interfaceFeedback);
  return choice === "sounds" && !interfaceSounds ? "off" : choice;
}
const soundChoice: FeedbackChoice = { id: "sounds", label: "Sounds", detail: "A soft click as you press, switch and send." };
const offChoice: FeedbackChoice = { id: "off", label: "Off", detail: "Nothing beyond what you see." };

/** The interface feedback Settings offers to choose from: nothing on Android (the system's settings decide) or in a
 * terminal; else the OS's haptics where it has them, the sounds where sound plays, and off. Read it in a binding. */
export function feedbackChoices(): FeedbackChoice[] {
  if (cells || conventions.pressFeedback === "system") return [];
  const haptic = hapticChoices[conventions.pressFeedback];
  return [...(haptic ? [haptic] : []), ...(interfaceSounds && offersSounds() ? [soundChoice] : []), offChoice];
}

const available = cells ? Promise.resolve(false) : Sound.available().catch(() => false);
void available.then((yes) => soundAvailable.set(yes));
const loaded = new Map<Clip, Promise<Sound | undefined>>();
function load(name: Clip) {
  let sound = loaded.get(name);
  if (!sound) loaded.set(name, (sound = available.then((yes) => (yes ? Sound.load(sources[name]).catch(() => undefined) : undefined))));
  return sound;
}
if (!cells) {
  effect(() => void (sounds() && alerts.forEach(load)));
  effect(() => void (interfaceSounds && conventions.pressFeedback !== "system" && interfaceFeedback() === "sounds" && palette.forEach(load)));
}

/** Plays `clip` now (Settings plays the alert as Play sounds is switched on, so the user hears how loud it is). */
export const playClip = (name: Clip, rate = 1) => void load(name).then((sound) => sound?.play({ volume: volumeOf(name), rate }));

function apply(effect: Effect) {
  switch (effect.kind) {
    case "selection":
      return Haptics.selection();
    case "impact":
      return Haptics.impact(effect.style);
    case "notification":
      return Haptics.notification(effect.outcome);
    case "trackpad":
      return SystemFeedback.trackpad(effect.pattern);
    case "sound":
      return playClip(effect.clip, effect.rate);
    case "click":
      return SystemFeedback.click();
    case "attention":
      return Window.get("main")?.requestAttention();
  }
}

// One gesture, one cue: the gestures a handler tells wait for its end, and the heaviest plays, no closer than
// `spacing` to the last, so a burst of presses ticks at a pace a hand and an ear can take. Session events come from
// no gesture: they play as they come.
const spacing = 60;
let queued: { weight: number; effects: Effect[] } | undefined;
let lastCue = Number.NEGATIVE_INFINITY;

function cue(weight: number, effects: Effect[]) {
  if (queued) {
    if (weight > queued.weight) queued = { weight, effects };
    return;
  }
  queued = { weight, effects };
  queueMicrotask(() => {
    const chosen = queued;
    queued = undefined;
    const now = Date.now();
    if (!chosen || now - lastCue < spacing) return;
    lastCue = now;
    chosen.effects.forEach(apply);
  });
}

/** What a session event needs to know of its session. */
interface SessionEvent {
  /** The session is on screen in the app in front. */
  watching: boolean;
}

function situationNow(wanted: boolean, about?: SessionEvent): Situation {
  return {
    haptics,
    attention: systemWindows,
    feedback: conventions.pressFeedback,
    choice: chosenFeedback(),
    active: untracked(lifecycle) === "active",
    keyboard: untracked(inputModality) === "keyboard",
    finger: untracked(pointer) === "touch",
    watching: about?.watching ?? true,
    reduceMotion: untracked(reduceMotion),
    sounds: untracked(sounds),
    wanted,
  };
}

function gesture(event: Gesture) {
  const effects = effectsOf(event, situationNow(true));
  if (effects.length > 0) cue(gestures[event].weight, effects);
}

function session(event: Session, about: SessionEvent) {
  const wanted = untracked(notifyOn);
  effectsOf(event, situationNow(event === "approvalNeeded" ? wanted.approval : wanted.finished, about)).forEach(apply);
}

/** The events, by name. Each is told by the shared control that saw it (`button.tsx`, `switch.tsx`, `segmented.tsx`,
 * `sheet.tsx`, `sidebar-layout.ts`) or by what it is about; none comes from a hover, typing, a scroll or a stream. */
export const feedback = {
  /** A button was pressed. */
  pressed: () => gesture("pressed"),
  /** A switch or a toggle button turned on or off. */
  toggled: (on: boolean) => gesture(on ? "toggledOn" : "toggledOff"),
  /** A prompt was sent. */
  sent: () => gesture("sent"),
  /** A picker's, a segmented control's or a model's choice changed. */
  selectionChanged: () => gesture("selectionChanged"),
  /** A bottom sheet opened or closed. */
  sheetToggled: (open: boolean) => gesture(open ? "sheetOpened" : "sheetClosed"),
  /** A sheet's drag came to rest at another detent. */
  detentChanged: () => gesture("detentChanged"),
  /** A dragged edge snapped shut or open (the sidebar's). */
  snapped: () => gesture("snapped"),
  /** The drawer's drag passed its open or shut threshold: once per crossing. */
  drawerThreshold: () => gesture("drawerThreshold"),
  /** A long press opened an item's actions (the drawn menu or sheet; the system's menu plays its own). */
  longPressed: () => gesture("longPressed"),
  /** An approval was answered by a press. */
  approvalAnswered: (allowed: boolean) => gesture(allowed ? "approvalAllowed" : "approvalDenied"),
  /** A session asks for an approval. */
  approvalNeeded: (about: SessionEvent) => session("approvalNeeded", about),
  /** A session's turn finished. */
  turnFinished: (about: SessionEvent) => session("turnFinished", about),
  /** A session's turn stopped with an error. */
  turnFailed: (about: SessionEvent) => session("turnFailed", about),
};

// Waiting: `waits` (`src/ui/motion.ts`) says how long before a wait shows and how it grows; `waitPhase` follows it.

/** A wait as it shows: `idle` (nothing pending, nothing held), `quiet` (pending, drawn as nothing), `shown`, `slow`,
 * `late`. */
export type WaitPhase = "idle" | "quiet" | "shown" | "slow" | "late";

/**
 * The phase of the wait `pending` says, by `waits`: reactive, its timers ended with the calling scope. Content shows
 * while it is `idle` or `quiet`: a wait that ends inside `quiet` never drew a thing, and one that drew its placeholder
 * holds it `hold` before the content replaces it.
 */
export function waitPhase(pending: Accessor<boolean>): Accessor<WaitPhase> {
  const phase = signal<WaitPhase>("idle");
  let shownAt = 0;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => (timers.forEach(clearTimeout), (timers = []));
  const at = (ms: number, next: WaitPhase) => timers.push(setTimeout(() => (next === "shown" && (shownAt = Date.now()), phase.set(next)), ms));
  effect(() => {
    const waiting = pending();
    clear();
    if (waiting) {
      // A wait again while its placeholder is held: it stays drawn, and grows slow and late from now.
      if (untracked(phase) === "idle") {
        phase.set("quiet");
        at(waits.quiet, "shown");
      }
      at(waits.slow, "slow");
      at(waits.late, "late");
      return;
    }
    const was = untracked(phase);
    if (was === "idle" || was === "quiet") return phase.set("idle");
    const held = waits.hold - (Date.now() - shownAt);
    if (held > 0) at(held, "idle");
    else phase.set("idle");
  });
  cleanup(clear);
  return phase;
}

/** Whether a wait in `phase` shows its placeholder (rather than the content, or nothing). */
export const showsWait = (phase: WaitPhase) => phase === "shown" || phase === "slow" || phase === "late";
