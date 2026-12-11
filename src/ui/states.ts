// Interaction states that depend on the renderer and the input in use (the Input axis: `src/lib/input.ts`).
// Precedence among nsh's state variants (crates/nsh-core/src/tailwind `mod rank`): `hover:` beats `selected:` and
// `checked:`, and `aria-selected:`, `aria-checked:` and `aria-pressed:` beat `hover:`, `focus:` and `active:`. So a fill
// that must hold under the pointer (a chosen row, a toggle that is on) is `aria-*:`, and one the hover may wash over is
// `selected:`/`checked:`.
import { hovering } from "../lib/input";
import { token } from "nsh";
import { cells, os } from "../lib/traits";
import { paced } from "./motion";

// A terminal's cells have no room for a ring, so it fills the control instead. The ring comes at once: it follows the
// keyboard, and what the keyboard does never animates.
export const focusRing = cells ? "focus-visible:bg-ring" : "focus-visible:ring-2 focus-visible:ring-ring focus-visible:transition-none";
/** A row's ring in a list or an overlay (a menu's, a picker's, a file tree's), drawn inside its frame: outside, it would
 * crowd the popover's edge a few points away, or be clipped by the list's sides. */
export const rowFocusRing = cells ? "focus-visible:bg-ring" : "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:transition-none";

/** `classes` while a hover has been seen (`hovering()`): a finger's last tap, or a pen's that never hovered, would stay
 * "hovered". Call it in a binding (a JSX `class`), so it follows the input. */
export const hover = (classes: string) => (hovering() ? classes : "");

/** Hidden at rest while a pointer hovers, shown with a finger or a pen that has not hovered. Call it in a binding. */
export const reveal = () => hover("opacity-0 group-hover:opacity-100 focus-visible:opacity-100");

/**
 * How a pressed thing lets go: the one press pattern of every button, row and chip (Emil Kowalski's "instant in, fade
 * out"; nsh's design guides, "Layered feedback on controls"). A state's own `transition` decides how a change into it
 * moves (nsh's `transition::restyle`, as CSS), so the press (`active:transition-none`) lands in the frame the finger or
 * the button goes down, and the release settles back over `paced.quick` on the UI thread.
 * - Input axis: with a pointer that hovers, the settle lives on the hovered state (`hover:`), which is where a click
 *   lets go; everything else (a selection the arrow keys move, a focus) changes at once, since what the keyboard does
 *   never animates. With a finger there is no hover, so the settle is the rest state's.
 * - Settings axis: reduced motion lets go at once too (`motion-reduce:transition-none`, and nsh skips transitions then).
 * Call it in a binding (a JSX `class`), so it follows the input.
 */
const settle = () =>
  `${hovering() ? `hover:transition hover:${paced.quick} hover:ease-out` : `transition ${paced.quick} ease-out`} active:transition-none motion-reduce:transition-none`;

/** Android's press is Material's ripple (`press.ripple`), not a fill. */
const ripples = os === "android";

/** The press, by what is pressed. Read in a binding. */
export const press = {
  /** A row, a menu's trigger, a ghost button: the selection's tonal fill while held. */
  fill: () => (cells ? "active:bg-selected" : `${settle()} active:bg-selected`),
  /** `fill` for a control that also takes `ripple`: on Android the ripple is its press, so there is no fill. */
  tap: () => (ripples && !cells ? "" : press.fill()),
  /** Android's press, as an element's `android` prop beside `tap` (`android={press.ripple()}`): Material's ripple from
   * the touch, in the selection's color. The other platforms ignore it. Read in a binding. */
  ripple: () => ({ ripple: { color: token("selected") } }),
  /** A control drawn on a fill of its own (a primary button, Send, a thumbnail, a text action): it dims while held. */
  dim: () => (cells ? "" : `${settle()} active:opacity-75`),
  /** A compact control's body gives a little under the press (the guides' 0.97), on top of `fill` or `dim`; reduced
   * motion keeps it still. */
  give: cells ? "" : "active:scale-[0.97] motion-reduce:active:scale-100",
};
