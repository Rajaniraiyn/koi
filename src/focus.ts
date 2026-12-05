// Where the focus goes, once for every platform. Desktops, the web and a
// terminal keep it in the composer (on launch, a session shown, a picker or
// menu closed); touch screens never raise the keyboard on their own, only when
// the user asks for a new prompt (+), as Messages and ChatGPT do, or keeps
// typing as a draft becomes its session.
import type { InputRef } from "nsh";
import { touch } from "./nav";

/** The composer takes the focus when it shows: not on touch screens. */
export const focusOnShow = !touch;

/** What the composer registers: its text area, which it focuses with the caret at the end (T3 Code's `focusAtEnd`). */
type Focusable = Pick<InputRef, "focus">;

let composer: Focusable | undefined;
/** Whether the composer shown has the focus now. */
let focused = false;
/** The next composer to show takes the focus, on touch screens too (`requestComposerFocus`). */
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

/** The composer shown says when it takes or loses the focus. */
export function composerFocused(now: boolean) {
  focused = now;
}

/** Back to the composer after a picker, menu or dialog closed (not on touch screens, where it would raise the keyboard). */
export function focusComposer() {
  if (!touch) composer?.focus();
}

/**
 * The user asked for a prompt (a phone's New session): the composer that shows next takes the focus, raising the
 * keyboard on touch screens too. When none comes (the draft was shown already) the one shown takes it; once, either way.
 */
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

/** Whether a composer showing now takes the focus: on desktops always, on touch screens once when asked. Read once, as it mounts. */
export function takeFocusOnShow() {
  if (!requested) return focusOnShow;
  requested = false;
  return true;
}
