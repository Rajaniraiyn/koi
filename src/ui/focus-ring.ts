import { terminal } from "../lib/platform";
// The keyboard's focus, drawn apart from hover (a faint fill) and selection (a
// stronger fill; in a terminal also a ▌ in the primary color): a ring in the
// theme's `ring` color just outside the control. A terminal's Cells have no
// room for a ring, so there the control is filled with the same token instead.

/** The `focus-visible:` classes every control the keyboard reaches takes: Tab and the arrows show it, a press does not. */
export const focusRing = terminal ? "focus-visible:bg-ring" : "focus-visible:ring-2 focus-visible:ring-ring";
