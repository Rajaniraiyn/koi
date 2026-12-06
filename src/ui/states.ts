// Interaction states that depend on the renderer and the input in use.
import { hover as hovers } from "../lib/input";
import { cells } from "../lib/traits";

// A terminal's cells have no room for a ring, so it fills the control instead.
export const focusRing = cells ? "focus-visible:bg-ring" : "focus-visible:ring-2 focus-visible:ring-ring";

/** `classes` while a pointer that hovers is in use: a finger's last tap would stay "hovered". Call it in a binding
 * (a JSX `class`), so it follows the input. */
export const hover = (classes: string) => (hovers() ? classes : "");

/** Hidden at rest while a pointer hovers, shown with a finger. Call it in a binding. */
export const reveal = () => hover("opacity-0 group-hover:opacity-100 focus-visible:opacity-100");

/** @deprecated A snapshot of `reveal()` at startup, for callers not yet in a binding (Phase 1 moves them to `reveal()`). */
export const revealed = reveal();
