// The interaction states every control shares, so they read the same
// everywhere: hover a faint fill, only where a pointer hovers (a touch screen's
// last tap would stay "hovered", and a terminal has no pointer); pressed and
// selected the stronger `selected` fill; the keyboard's focus a ring in the
// theme's `ring` color just outside the control, never the hover fill. A
// terminal's Cells have no room for a ring, so there the control is filled with
// the same token instead.
import { pointer, terminal } from "../lib/platform";

/** The `focus-visible:` classes every control the keyboard reaches takes: Tab and the arrows show it, a press does not. */
export const focusRing = terminal ? "focus-visible:bg-ring" : "focus-visible:ring-2 focus-visible:ring-ring";

/** `classes` (`hover:` and `group-hover:` variants) where a pointer hovers; nothing on touch screens and in a terminal. */
export const hover = (classes: string) => (pointer ? classes : "");

/**
 * A control shown only under the pointer or the keyboard's focus (a row's New session): with a pointer it is hidden at
 * rest, as the same command is in the row's context menu; on touch screens it always shows.
 */
export const revealed = pointer ? "opacity-0 group-hover:opacity-100 focus-visible:opacity-100" : "";
