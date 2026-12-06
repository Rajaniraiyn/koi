// Feedback beyond motion: the one module that decides which haptic, sound or attention request an event plays. A call
// site names what happened (`feedback.sent()`, `feedback.approvalNeeded(...)`) and never which effect plays, so every
// rule is here and nowhere else. Each effect follows its own axis:
// - haptics (platform class: `haptics`, phones and tablets): under the finger, while Koi is in front; the OS drops them
//   when the user turned system haptics off (nsh/mobile `Haptics`);
// - attention (platform class: `systemWindows`): the Dock's bounce or the taskbar's flash, never `critical`, only while
//   Koi is not the app in front (nsh/desktop `Window.requestAttention`);
// - sound (user setting: Settings › General › Sounds, off by default): two quiet clips, only while Koi is not in front
//   or the session is off screen. iOS mixes them as ambient audio, so its silent switch mutes them; a muted device
//   plays silence (nsh `Sound`).
// Reduced motion (user setting) drops what accompanies motion: the drawer's threshold tick (the drawer then appears at
// once, with no drag to mark) and the Dock's bounce; the badge, the taskbar's progress and the notification still say it.
//
// It also holds the waiting thresholds every loading state shows by (`waitPhase`, by `waits` in `src/ui/motion.ts`).
import { type Accessor, cleanup, effect, lifecycle, reduceMotion, signal, Sound, untracked } from "nsh";
import { Window } from "nsh/desktop";
import { Haptics, type HapticImpact, type HapticNotification } from "nsh/mobile";
import finishedClip from "../assets/sounds/finished.wav";
import needsYouClip from "../assets/sounds/needs-you.wav";
import type { ApprovalDecision } from "../host";
import { cells, haptics, systemWindows } from "../lib/traits";
import { notifyOn, sounds } from "../settings/preferences";
import { waits } from "../ui/motion";

/** What happened, as a call site names it. */
export type FeedbackEvent =
  | "sent"
  | "selectionChanged"
  | "drawerThreshold"
  | "longPressed"
  | "approvalNeeded"
  | "approvalAllowed"
  | "approvalDenied"
  | "turnFinished"
  | "turnFailed";

/** The two clips: a turn that finished, and a session that needs you (an approval, a failure). */
export type Clip = "finished" | "needsYou";

export type Effect =
  | { kind: "selection" }
  | { kind: "impact"; style: HapticImpact }
  | { kind: "notification"; outcome: HapticNotification }
  | { kind: "attention" }
  | { kind: "sound"; clip: Clip };

/** Where the user is when it happens. */
export interface Situation {
  /** The device has haptics (platform class). */
  haptics: boolean;
  /** The OS has windows that ask for attention (platform class). */
  attention: boolean;
  /** Koi is the app in front (`lifecycle() === "active"`). */
  active: boolean;
  /** The session it is about is on screen, in the app in front. */
  watching: boolean;
  /** The user asked for less motion. */
  reduceMotion: boolean;
  /** The user switched Sounds on. */
  sounds: boolean;
  /** The user's notify setting for this event (Settings › General › Notifications); in-app feedback ignores it. */
  wanted: boolean;
}

/**
 * The effects of `event` in `situation`: every rule of the module, as a pure function the tests read.
 * - In-app feedback (a send, a choice, the drawer, a held item, an answered approval, a failure you watch) plays only
 *   under the finger, in front, and asks no setting but the OS's.
 * - Out-of-sight feedback (an approval needed, a turn that ended) follows the user's notify setting: a haptic only in
 *   front (a buzz from the background says nothing the notification does not), attention only while Koi is not in
 *   front, a sound only while Koi is not in front or the session is off screen.
 */
export function effectsOf(event: FeedbackEvent, situation: Situation): Effect[] {
  const touch = situation.haptics && situation.active;
  const away = !situation.active;
  const unseen = away || !situation.watching;
  const attention = situation.attention && away && !situation.reduceMotion;
  const sound = (clip: Clip): Effect[] => (situation.sounds && unseen ? [{ kind: "sound", clip }] : []);
  const out = (...effects: (Effect | false)[]) => effects.filter((effect): effect is Effect => effect !== false);
  switch (event) {
    case "sent":
      return out(touch && { kind: "impact", style: "light" });
    case "selectionChanged":
      return out(touch && { kind: "selection" });
    case "drawerThreshold":
      return out(touch && !situation.reduceMotion && { kind: "selection" });
    case "longPressed":
      return out(touch && { kind: "impact", style: "medium" });
    case "approvalAllowed":
      return out(touch && { kind: "notification", outcome: "success" });
    case "approvalDenied":
      // A refusal is not a failure: a light tap, not the error haptic.
      return out(touch && { kind: "impact", style: "light" });
    case "approvalNeeded":
      if (!situation.wanted) return [];
      return [...out(touch && { kind: "notification", outcome: "warning" }, attention && { kind: "attention" }), ...sound("needsYou")];
    case "turnFinished":
      // Watched, the reply's end is on screen: nothing to add.
      if (!situation.wanted) return [];
      return [...out(attention && { kind: "attention" }), ...sound("finished")];
    case "turnFailed":
      // Watched, the error shows where you look, with the error haptic; unwatched it is the notify setting's.
      if (situation.watching && situation.active) return out(touch && { kind: "notification", outcome: "error" });
      if (!situation.wanted) return [];
      return [...out(attention && { kind: "attention" }), ...sound("needsYou")];
  }
}

// Sound: loaded once, when Sounds is first on, and kept.

const sources: Record<Clip, string> = { finished: finishedClip, needsYou: needsYouClip };
/** Quiet: under the system's own alerts. */
const volume = 0.5;
/** Whether this platform plays sound: unknown until asked, `false` in a terminal. */
const soundAvailable = signal<boolean | undefined>(cells ? false : undefined);
/** Whether Settings offers Sounds: unless the platform is known to play none (so the row never appears late). */
export const offersSounds = () => soundAvailable() !== false;
let loaded: Promise<Partial<Record<Clip, Sound>>> | undefined;

function clips() {
  loaded ??= (async () => {
    const available = await Sound.available().catch(() => false);
    soundAvailable.set(available);
    if (!available) return {};
    const entries = await Promise.all(
      Object.entries(sources).map(async ([clip, src]) => [clip, await Sound.load(src).catch(() => undefined)] as const),
    );
    return Object.fromEntries(entries.filter(([, sound]) => sound));
  })();
  return loaded;
}
if (!cells) effect(() => void (sounds() && clips()));

/** Plays `clip` now (Settings plays it as Sounds is switched on, so the user hears how loud it is). */
export const playClip = (clip: Clip) => void clips().then((all) => all[clip]?.play({ volume }));

function apply(effect: Effect) {
  switch (effect.kind) {
    case "selection":
      return Haptics.selection();
    case "impact":
      return Haptics.impact(effect.style);
    case "notification":
      return Haptics.notification(effect.outcome);
    case "attention":
      return Window.get("main")?.requestAttention();
    case "sound":
      return playClip(effect.clip);
  }
}

/** What a session event needs to know of its session. */
export interface SessionEvent {
  /** The session is on screen in the app in front. */
  watching: boolean;
}

function play(event: FeedbackEvent, about?: SessionEvent) {
  const wanted = untracked(notifyOn);
  const situation: Situation = {
    haptics,
    attention: systemWindows,
    active: untracked(lifecycle) === "active",
    watching: about?.watching ?? true,
    reduceMotion: untracked(reduceMotion),
    sounds: untracked(sounds),
    wanted: event === "approvalNeeded" ? wanted.approval : wanted.finished,
  };
  for (const each of effectsOf(event, situation)) apply(each);
}

/** The events, by name. */
export const feedback = {
  /** A prompt was sent. */
  sent: () => play("sent"),
  /** A picker's, a segmented control's or a model's choice changed (not by the keyboard's arrows: they need none). */
  selectionChanged: () => play("selectionChanged"),
  /** The drawer's drag passed its open or shut threshold: once per crossing. */
  drawerThreshold: () => play("drawerThreshold"),
  /** A long press opened an item's actions (the drawn menu or sheet; the system's menu plays its own). */
  longPressed: () => play("longPressed"),
  /** An approval was answered by a press (its keys, Mod+Return and Escape, need none: no finger is there). */
  approvalAnswered: (decision: ApprovalDecision) => play(decision === "deny" ? "approvalDenied" : "approvalAllowed"),
  /** A session asks for an approval. */
  approvalNeeded: (session: SessionEvent) => play("approvalNeeded", session),
  /** A session's turn finished. */
  turnFinished: (session: SessionEvent) => play("turnFinished", session),
  /** A session's turn stopped with an error. */
  turnFailed: (session: SessionEvent) => play("turnFailed", session),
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
