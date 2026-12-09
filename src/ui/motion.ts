// Motion tokens: how long each kind of change takes. A feature names a role here, never a time of its own, so the
// app's pace is set in one place (`tokens-lint.test.ts` holds the .tsx files to that). Springs time themselves: the one
// for structure (`structural`), its layout transition (`structuralMove`, which every glide, slide and shared element
// moves on) and the layout glide on it (`glide`, with `Steady` in `steady.tsx` for the content it narrows) are here too,
// and so are the shared patterns built on these tokens (`popupMotion`, `shared`; the press is `states.press`). Reduced motion is each transition's own decision: a class
// transition adds `motion-reduce:transition-none`, a JS one reads `reduceMotion()`; nsh's shared elements and motions
// land at once by themselves.
import { cleanup, effect, inputModality, LayoutAnimation, type LayoutAnimationAnimation, reduceMotion, signal, untracked } from "nsh";

/** Milliseconds by what moves. */
export const durations = {
  /** A wash under the pointer or a press: colors and opacity settling, a grip showing. */
  quick: 150,
  /** A part changing state while it is read: a to-do's mark turning done. */
  state: 200,
  /** A shape becoming another: the composer's corners going from pill to card. */
  morph: 260,
  /** What comes in with a shape change waits this long, so it follows the shape rather than racing it. */
  beat: 60,
};

/** A live label's shimmer (`shimmer.tsx`), in milliseconds: its band crosses the text in `sweep`, once each `period`. */
export const shimmer = { sweep: 1400, period: 2200 };

/**
 * Waiting: how long before a wait shows, and how it grows (mewla's table), in milliseconds. Under `quiet` nothing is
 * drawn but the press (most answers arrive inside it); a placeholder once drawn stays at least `hold`, so it never
 * flashes; from `slow` it says it is slow; from `late` it offers Try again. `waitPhase` (`src/ui/feedback.ts`) follows it.
 */
export const waits = { quiet: 150, hold: 300, slow: 3_000, late: 15_000 };

/** A press this recent (ms) made the change it sees: a segment's slide, a composer's focus. Anything later, or none, is the app's own or the keyboard's. */
export const pressReach = 600;

/** The transition durations as classes, written out whole so the build checks them. */
export const paced = {
  quick: "duration-150",
  state: "duration-200",
  morph: "duration-260",
};

/** Structural motion: a critically damped spring, which settles without overshoot (from a flick in about 300 ms, as
 * ChatGPT's drawer does). The sessions drawer, the panels' page, the sidebar's slide and every glide of the window's
 * layout move on it. */
export const structural = { stiffness: 420, damping: 42, mass: 1 };
/** How long `structural` takes to settle from rest to within a thousandth of its way (ωt ≈ 9.2 at ω = √420). */
export const settle = 450;
/** `structural` as a layout transition: a frame that moves or resizes on it (nsh's `animateLayout`, a layout animation's
 * phase, a shared element's `sharedTransition`). */
export const structuralMove: LayoutAnimationAnimation = { type: "spring", ...structural };

/** A deck of cards stacked behind its front one (the composer's tray in a short room): each card behind lifts `peek`
 * points above the one before it and stands `shrink` smaller, so its top edge shows; `shown` stand visibly behind, the
 * rest behind the last of them. */
export const deck = { peek: 5, shrink: 0.04, shown: 2 };

/**
 * A shared element's key (nsh's `sharedElement` / `sharedBounds`) for a move a pointer or a finger makes: none while the
 * keyboard is the input, so what a key changes lands at once (a view made then carries no key and pairs with nothing),
 * as everything the keyboard does. nsh places the view at once under reduced motion. Read in a binding.
 */
export const shared = (key: string) => (inputModality() === "keyboard" ? undefined : key);

const streams = signal(0);
/**
 * Marks a surface that is streaming while `live` holds (a conversation taking a turn), for the calling scope: no
 * `glide` runs meanwhile. A glide animates every frame of its commit, app-wide (nsh's docs/animation.md, "Layout
 * animation"), so one fired while words arrive would spring the growing rows along with the layout. Call it while rendering.
 */
export function streaming(live: () => boolean) {
  effect(() => {
    if (!live()) return;
    streams.update((count) => count + 1);
    cleanup(() => streams.update((count) => count - 1));
  });
}

/** Whether a layout change made now glides: not under reduced motion, not while a conversation streams, not from the
 * keyboard. Read untracked: it decides one change, not a binding. */
export const glides = () => untracked(() => !reduceMotion() && streams() === 0 && inputModality() !== "keyboard");

/** A glide is moving: from its start until it settles, the content of a pane it narrows keeps its width (`Steady`). Each
 * glide that starts, interrupting another or not, counts one more, so a `Steady` pins again to what it has then. */
const holds = signal(0);
/** The glides moving now, counted from the first; 0 while none moves. Read in a binding. */
export const holding = () => holds();
let lapsed: ReturnType<typeof setTimeout> | undefined;
/** Holds for a glide starting now; what it returns lets go once that glide ends, unless another started since. nsh
 * reports the end of the layout animation; should a platform not, the hold lapses on its own well after the spring has
 * settled, so content never stays pinned. */
function hold() {
  const mine = untracked(holds) + 1;
  holds.set(mine);
  const release = () => {
    if (untracked(holds) !== mine) return;
    clearTimeout(lapsed);
    holds.set(0);
  };
  clearTimeout(lapsed);
  lapsed = setTimeout(release, 4 * settle);
  return release;
}

/**
 * Makes `change` a glide: the frames it moves (an island, a dock, the sidebar's) spring to their new places on the UI
 * thread, from one layout of the new state; nothing is laid out again on the way. What it adds shows at once at its
 * place and what it removes goes at once: no view fades. A glide covers every frame of its commit, app-wide, and a
 * dock's change rebuilds parts of the area (a split that collapses frames its surviving group anew, a new tab's content
 * takes the group's place): faded in, those would wash the panes' content out and back, the flash a glide must never
 * make. Only frames move.
 *
 * Text keeps the lines it is set in for the new state while its frame moves. A pane that widens reveals its new, longer
 * lines as its edge goes; one that narrows would show its new, shorter lines at once with an empty strip beside them
 * until its edge caught up, so a pane's content that may narrow is a `Steady`, which keeps the width it had (clipped
 * by the closing frame) and sets its lines once, as the glide settles.
 *
 * For a change the pointer or a finger asked for: a keystroke's (a shortcut, the palette, the menu bar, Return on a
 * focused button) is `change` at once, as is every change under reduced motion and while a conversation streams
 * (`streaming`).
 */
export function glide(change: () => void) {
  if (glides()) LayoutAnimation.configureNext({ duration: settle, update: structuralMove }, hold());
  change();
}

/** The side of its trigger a popup went on (nsh's `onPosition` placement), and how it lines up along it. */
export type PopupSide = "top" | "bottom" | "left" | "right";
type PopupAlign = "start" | "center" | "end";

/** The popup's corner nearest its trigger, written out whole: above or below it, the corner along the line mirrors for
 * a right-to-left language (`rtl:`); beside it, along the vertical. */
const origins: Record<PopupSide, Record<PopupAlign, string>> = {
  bottom: { start: "origin-top-left rtl:origin-top-right", center: "origin-top", end: "origin-top-right rtl:origin-top-left" },
  top: { start: "origin-bottom-left rtl:origin-bottom-right", center: "origin-bottom", end: "origin-bottom-right rtl:origin-bottom-left" },
  right: { start: "origin-top-left", center: "origin-left", end: "origin-bottom-left" },
  left: { start: "origin-top-right", center: "origin-right", end: "origin-bottom-right" },
};

/**
 * A popup that grows out of its trigger and goes back into it (Emil Kowalski's origin-aware popovers; nsh's guides,
 * "Popups grow from where they belong"): from the corner nearest the trigger, from 96 % and clear, eased out over
 * `paced.state`; it leaves the same way and faster (`paced.quick`). For nsh's `Popover`, `Menu` and `ContextMenu`
 * (`popupClass` + `popupStartingClass` + `popupEndingClass`); nsh shows and hides them at once under reduced motion,
 * and so does the class. Modals stay centred and do not use it.
 */
export const popupMotion = (side: PopupSide, align: PopupAlign = "start") => ({
  class: `transition ${paced.state} ease-out motion-reduce:transition-none ${origins[side][align]}`,
  starting: "opacity-0 scale-[0.96]",
  ending: `opacity-0 scale-[0.96] ${paced.quick}`,
});
