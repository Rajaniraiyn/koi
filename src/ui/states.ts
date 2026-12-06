// Interaction states that depend on the renderer and the input in use (the Input axis: `src/lib/input.ts`).
// Precedence among nsh's state variants (crates/nsh-core/src/tailwind `mod rank`): `hover:` beats `selected:` and
// `checked:`, and `aria-selected:`, `aria-checked:` and `aria-pressed:` beat `hover:`, `focus:` and `active:`. So a fill
// that must hold under the pointer (a chosen row, a toggle that is on) is `aria-*:`, and one the hover may wash over is
// `selected:`/`checked:`.
import { hover as hovers } from "../lib/input";
import { cells } from "../lib/traits";

// A terminal's cells have no room for a ring, so it fills the control instead.
export const focusRing = cells ? "focus-visible:bg-ring" : "focus-visible:ring-2 focus-visible:ring-ring";

/** `classes` while a pointer that hovers is in use: a finger's last tap would stay "hovered". Call it in a binding
 * (a JSX `class`), so it follows the input. */
export const hover = (classes: string) => (hovers() ? classes : "");

/** Hidden at rest while a pointer hovers, shown with a finger. Call it in a binding. */
export const reveal = () => hover("opacity-0 group-hover:opacity-100 focus-visible:opacity-100");
