// The input in use, followed at runtime: which pointer last acted (a finger, a mouse or trackpad, a pen), whether a
// hover has really been seen, whether a hardware keyboard is typing, and which input opened what is opening now. Any
// device can have any input: a laptop with a touch screen, a phone or tablet with a mouse, trackpad, pen and keyboard.
// Each starts from the platform's likely default (`traits.likelyPointer`) and follows the events from there.
//
// Each signal answers one question, so a decision names the one it means:
// - `direct()`: the hand is on the glass (a finger or a pen). It covers what is under it and has no reliable hover, so
//   swipes, the bottom sheet's form and a long press's actions follow it. Android handles a stylus as touch input.
// - `coarse()`: a finger. Only a finger is imprecise, so target sizes, hit slop and the soft keyboard's etiquette
//   follow it; a pen keeps a pointer's dense targets.
// - `hovering()`: a hover has been seen (a mouse's move, or a pen's over the glass before it touches), so hover washes,
//   tooltips, rest-to-open and controls `reveal()`ed under the pointer apply. A pen that has not hovered (most pens,
//   most of the time) sees what a finger sees.
// - `keyed()`: the keyboard caused what is happening now (nsh's `inputModality`, which the platform reports before any
//   handler runs). A surface reads it as it opens: anchored, its focus on the first item, no motion.
// - `hardwareKeyboard()`: a hardware keyboard is typing (hints, Return-to-send, focusing a field without a soft keyboard).
//
// One place hears every press and mouse move: the root view spreads `inputListeners` (a capture of touches, which mice
// and pens raise too with their own `pointerType`, and a mouse move), and a modal root that is its own surface spreads
// them too. Code that hears a pointer elsewhere reports it with `notePointer`.
// Switches happen only on a clear change: a finger's touch switches to touch, a mouse that really moves (not the move a
// platform invents right after a touch, nor a stray hover on a phone) switches to mouse, and a soft keyboard showing
// ends the hardware keyboard until the next hardware key.
import { computed, effect, inputModality, keyboardFrame, signal, untracked, type Accessor, type GestureResponderEvent, type MouseEvent, type PointerType } from "nsh";
import { cells, likelyKeyboard, likelyPointer } from "./traits";

export type Pointer = PointerType;

/** After a touch, mouse moves this soon are the platform's emulation of it (Windows, browsers), not a mouse. */
const touchEcho = 800;
/** A pen that hovered this soon before it touched hovers: it came down out of a hover (an Apple Pencil over an iPad
 * Pro, a Surface Pen in range), so its next lift hovers again. */
const penHover = 500;
/** A soft keyboard taller than this is up; iOS's shortcuts bar over a hardware keyboard is shorter. */
const softKeyboard = 120;

const pointerNow = signal<Pointer>(likelyPointer);
// A hover is assumed where a mouse is the likely pointer, so the first frame has its washes; a phone waits to see one.
const hoverSeen = signal(!cells && likelyPointer === "mouse");
const keyboardNow = signal(likelyKeyboard);
const keyboardEver = signal(likelyKeyboard);
let lastTouch = Number.NEGATIVE_INFINITY;
let lastPenHover = Number.NEGATIVE_INFINITY;
let lastX = Number.NaN;
let lastY = Number.NaN;

/** The pointer that acted last: `"touch"`, `"mouse"` (a trackpad too) or `"pen"`. */
export const pointer: Accessor<Pointer> = pointerNow;
/** The hand is on the glass: a finger or a pen acted last. Swipes, the sheet form and a long press's actions follow it. */
export const direct = computed(() => pointerNow() !== "mouse");
/** A finger acted last: coarse targets, hit slop and the soft keyboard's etiquette. */
export const coarse = computed(() => pointerNow() === "touch");
/** A hover has been seen since the last press that could not hover (a finger's, a pen's straight onto the glass): hover
 * washes, tooltips, rest-to-open and `reveal()`ed controls apply. Never in a terminal's cells. */
export const hovering: Accessor<boolean> = hoverSeen;
/** The keyboard caused what happens now: read it as a surface opens (anchored, focus on its first item, no motion). */
export const keyed = () => inputModality() === "keyboard";
/** A hardware keyboard is typing: show shortcut hints, let Return send, focus fields without raising a soft keyboard. */
export const hardwareKeyboard: Accessor<boolean> = keyboardNow;
/** A hardware keyboard has typed in this run (or is the platform's default): what only a keyboard uses (its shortcuts'
 * page) stays once found, rather than coming and going with the last key. */
export const keyboardKnown: Accessor<boolean> = keyboardEver;

/** A pointer of `kind` acted (a press, a pan, a mouse move another listener heard). */
export function notePointer(kind: Pointer) {
  if (kind === "touch") lastTouch = Date.now();
  pointerNow.set(kind);
}

const pressWatchers = new Set<() => void>();
/** Hears every press the root's listeners hear (a finger's, a pen's, a mouse button's), before the views under it take
 * it: a surface that closes on a press outside it marks its own presses and closes on the others. Returns its stop. */
export function onAnyPress(listener: () => void): () => void {
  pressWatchers.add(listener);
  return () => pressWatchers.delete(listener);
}

function touched(e: GestureResponderEvent) {
  notePointer(e.pointerType);
  for (const watcher of pressWatchers) watcher();
  // A finger never hovers; a pen does only when it came down out of a hover. A mouse's press keeps its hover.
  if (e.pointerType === "touch" || (e.pointerType === "pen" && Date.now() - lastPenHover > penHover)) hoverSeen.set(false);
}

/**
 * Where a finger is the likely pointer, how many moves in a row (each within `glide` ms of the last) make a mouse: a
 * mouse glides, while a stray hover (Android reports any hover as a mouse's, a system view's own among them) is one
 * or two. Elsewhere one move does.
 */
const glidingMoves = likelyPointer === "touch" ? 4 : 1;
const glide = 250;
let glided = 0;
let lastMove = Number.NEGATIVE_INFINITY;

function moved(e: MouseEvent) {
  const at = e.pagePosition;
  const still = lastX === at.x && lastY === at.y;
  lastX = at.x;
  lastY = at.y;
  const now = Date.now();
  // A modifier change reports a move without one; a move just after a touch is the touch's echo.
  if (still || (e.pointerType === "mouse" && now - lastTouch < touchEcho)) return;
  glided = now - lastMove < glide ? glided + 1 : 1;
  lastMove = now;
  if (e.pointerType === "mouse" && glided < glidingMoves) return;
  notePointer(e.pointerType);
  // A move with no button down is a hover: a mouse's, or a pen's over the glass. Android reports a finger's hover as a
  // move too, which is no hover a pointer can rest.
  if (e.pointerType !== "touch" && e.pressedButton === null) {
    if (e.pointerType === "pen") lastPenHover = now;
    if (!cells) hoverSeen.set(true);
  }
}

/** Spread on the root view (and a modal surface's root) to follow every press and mouse move in it. */
export const inputListeners = {
  onTouchStartCapture: touched,
  onMouseMove: moved,
};

// A key typed while no soft keyboard is up is a hardware keyboard's (a browser counts a soft keyboard's keys too). It
// holds through clicks and taps, so shortcut hints and Return-to-send stay while the hands move to the pointer and back.
effect(() => {
  if (inputModality() === "keyboard" && untracked(keyboardFrame).height <= softKeyboard) {
    keyboardNow.set(true);
    keyboardEver.set(true);
  }
});
// The soft keyboard rose: typing goes through it, whatever was typed on before.
effect(() => {
  if (keyboardFrame().height > softKeyboard) keyboardNow.set(false);
});
