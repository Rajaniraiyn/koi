// The input in use, followed at runtime: which pointer last acted (a finger, a mouse or trackpad, a pen), whether it
// hovers, and whether a hardware keyboard is typing. Any device can have any input: a laptop with a touch screen, a
// phone or tablet with a mouse, trackpad and keyboard. Each starts from the platform's likely default
// (`traits.likelyPointer`) and follows the events from there, so target sizes, density, hover affordances, shortcut
// hints and Return-to-send follow what the user is actually holding.
//
// One place hears every press and mouse move: the root view spreads `inputListeners` (a capture of touches, which mice
// and pens raise too with their own `pointerType`, and a mouse move), and a modal root that is its own surface spreads
// them too. Keys come from nsh's `inputModality`, which every platform reports (a phone's hardware keyboard among them)
// before any handler runs, so no view listens to keys for it. Code that hears a pointer elsewhere reports it with
// `notePointer`.
// Switches happen only on a clear change: a finger's touch switches to touch, a mouse that really moves (not the move a
// platform invents right after a touch, nor a stray hover on a phone) switches to mouse, and a soft keyboard showing
// ends the hardware keyboard until the next hardware key.
import { computed, effect, inputModality, keyboardFrame, signal, untracked, type Accessor, type GestureResponderEvent, type MouseEvent, type PointerType } from "nsh";
import { cells, likelyKeyboard, likelyPointer } from "./traits";

export type Pointer = PointerType;

/** After a touch, mouse moves this soon are the platform's emulation of it (Windows, browsers), not a mouse. */
const touchEcho = 800;
/** A soft keyboard taller than this is up; iOS's shortcuts bar over a hardware keyboard is shorter. */
const softKeyboard = 120;

const pointerNow = signal<Pointer>(likelyPointer);
const keyboardNow = signal(likelyKeyboard);
let lastTouch = Number.NEGATIVE_INFINITY;
let lastX = Number.NaN;
let lastY = Number.NaN;

/** The pointer that acted last: `"touch"`, `"mouse"` (a trackpad too) or `"pen"`. */
export const pointer: Accessor<Pointer> = pointerNow;
/** Hover states, tooltips and controls revealed under the pointer apply: a mouse or a pen over the screen, not a
 * finger, and never in a terminal's cells. */
export const hover = computed(() => !cells && pointerNow() !== "touch");
/** Coarse targets apply: a finger acted last. */
export const coarse = computed(() => pointerNow() === "touch");
/** A hardware keyboard is typing: show shortcut hints, let Return send, focus fields without raising a soft keyboard. */
export const hardwareKeyboard: Accessor<boolean> = keyboardNow;

/** A pointer of `kind` acted (a press, a pan, a mouse move another listener heard). */
export function notePointer(kind: Pointer) {
  if (kind === "touch") lastTouch = Date.now();
  pointerNow.set(kind);
}

function touched(e: GestureResponderEvent) {
  notePointer(e.pointerType);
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
}

/** Spread on the root view (and a modal surface's root) to follow every press and mouse move in it. */
export const inputListeners = {
  onTouchStartCapture: touched,
  onMouseMove: moved,
};

// A key typed while no soft keyboard is up is a hardware keyboard's (a browser counts a soft keyboard's keys too). It
// holds through clicks and taps, so shortcut hints and Return-to-send stay while the hands move to the pointer and back.
effect(() => {
  if (inputModality() === "keyboard" && untracked(keyboardFrame).height <= softKeyboard) keyboardNow.set(true);
});
// The soft keyboard rose: typing goes through it, whatever was typed on before.
effect(() => {
  if (keyboardFrame().height > softKeyboard) keyboardNow.set(false);
});
