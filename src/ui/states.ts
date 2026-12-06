import { pointer, terminal } from "../lib/platform";

// A terminal's cells have no room for a ring, so it fills the control instead.
export const focusRing = terminal ? "focus-visible:bg-ring" : "focus-visible:ring-2 focus-visible:ring-ring";

/** Only where a pointer hovers: a touch screen's last tap would stay "hovered". */
export const hover = (classes: string) => (pointer ? classes : "");

/** Hidden at rest with a pointer; always shown on touch screens. */
export const revealed = pointer ? "opacity-0 group-hover:opacity-100 focus-visible:opacity-100" : "";
