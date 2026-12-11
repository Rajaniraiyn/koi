// Composer focus: desktops, the web and terminals keep it in the composer; touch screens raise
// the keyboard only when the user asks for a new prompt or keeps typing as a draft becomes its session.
import type { InputRef } from "nsh";
import { hardwareKeyboard } from "./input";
import { onAction } from "./keys";

/** What the composer registers: its text area, focused with the caret at the end. The newest composer shown is the one
 * every request below focuses (Mod+L too: one handler for the app, never one per composer). */
type Focusable = Pick<InputRef, "focus">;

let composer: Focusable | undefined;
/** Whether the composer shown has the focus now. */
let focused = false;
/** The next composer to show takes the focus, on touch screens too. */
let requested = false;

/** The composer shown registers its text area; the returned function unregisters it. */
export function registerComposer(input: Focusable) {
  composer = input;
  return () => {
    if (composer !== input) return;
    composer = undefined;
    focused = false;
  };
}

onAction("koi::FocusComposer", () => composer?.focus());

/** The composer shown says when it takes or loses the focus. */
export function composerFocused(now: boolean) {
  focused = now;
}

/** Whether the composer shown has the focus now: what a card that wants it must not take. */
export const composerHasFocus = () => focused;

/** Back to the composer after a picker, menu or dialog closed (not on touch screens, where it would raise the keyboard). */
export function focusComposer() {
  if (hardwareKeyboard()) composer?.focus();
}

/** The user asked for a prompt: the composer that shows next (else the one shown) takes the focus, once, raising the keyboard on touch screens. */
export function requestComposerFocus() {
  requested = true;
  setTimeout(() => {
    if (!requested) return;
    requested = false;
    composer?.focus();
  });
}

/** A draft becoming its session: the session's composer keeps the focus if the draft's had it (a phone's keyboard stays up). */
export function keepComposerFocus() {
  if (focused) requestComposerFocus();
}

/** Whether a composer mounting now takes the focus: always on desktops, once when asked on touch screens. */
export function takeFocusOnShow() {
  if (!requested) return hardwareKeyboard();
  requested = false;
  return true;
}
