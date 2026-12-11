// Control geometry from the theme's target tokens, which follow the input in use (`src/theme/tokens.ts`): dense
// for a mouse, trackpad or pen, the OS's touch sizes after a finger. The classes never change; the tokens under them do.
import { token } from "nsh";
import { continuousCorners } from "../lib/traits";

export const control = "h-(--control) min-w-(--control)";
export const controlHeight = "min-h-(--control)";
/** A drawn button's height (`--button`): under a finger's target, which its slop makes up (`slopFor("button")`). */
export const buttonHeight = "min-h-(--button)";
export const small = "h-(--control-sm)";
export const smallHeight = "min-h-(--control-sm)";
export const tiny = "h-(--control-xs) min-w-(--control-xs)";
/** A list row; `rowLarge` one with a detail line. */
export const row = "min-h-(--row)";
export const rowLarge = "min-h-(--row-lg)";
/** A navigation list's item (`--nav-row`): the sidebar's sessions, drafts and machines. */
export const navRow = "min-h-(--nav-row)";
/** A file tree's row. */
export const treeRow = "h-(--tree-row)";
/** A search field's least height, as the command palette's. */
export const fieldHeight = "min-h-(--search)";
/** A bar over a page or panel, as tall as the scale's `--bar`, which is the short one in a short room (`roomTokens`). */
export const bar = "min-h-(--bar)";
/** A bar's row: its controls `--bar-inset` from its edges and `--bar-gap` apart. */
export const barRow = "flex-row items-center px-(--bar-inset) gap-(--bar-gap)";

/** The spacing rhythm: from a page's or card's edge to its content, between related parts, between sections. */
export const space = {
  inset: "p-(--space-inset)",
  insetX: "px-(--space-inset)",
  insetY: "py-(--space-inset)",
  gap: "gap-(--space-gap)",
  section: "gap-(--space-section)",
};

/** An overlay's edges (`ui/surface.ts`), one per form, so every sheet and every popover holds its content alike:
 * - `sheet`: a bottom sheet's sides to its content (cards, rows, text), Material's and iOS's 16, 24 from a medium width;
 * - `popover`: a popover's or menu's edge to its rows, a pointer's 4 and a finger's 8 (WinUI's touch padding);
 * - `card`: a popover of details (text, figures, not rows) to its content, as a card's. */
export const inset = {
  sheet: "px-(--sheet-inset)",
  popover: "p-(--popover-inset)",
  popoverX: "px-(--popover-inset)",
  card: "p-3",
};

/** Where a floating panel sits: kept `margin` from the window's edge, `snug` or `clear` points from its anchor (a field's own list, a hover card below its line: snug; menus, pickers, a card above, a tooltip: clear). */
export const overlay = { margin: 8, snug: 4, clear: 6 };

/** Icon sizes in points, by role. Read them in a binding (a JSX prop). */
export const iconSize = {
  /** A disclosure mark beside meta text (a heading's chevron). */
  get mark() {
    return token("icon-xs");
  },
  /** Inline with body text: a row's mark, a field's, a button's beside its label. */
  get inline() {
    return token("icon-sm");
  },
  /** An icon button's. */
  get control() {
    return token("icon");
  },
  /** In a header or toolbar. */
  get bar() {
    return token("icon-bar");
  },
  /** An empty state's one picture. */
  get hero() {
    return token("icon-hero");
  },
};

/** The icon roles `Glyph` takes. */
export type IconRole = "mark" | "inline" | "control" | "bar" | "hero";

type Frame = "control" | "button" | "control-sm" | "control-xs" | "row";

/** The hit slop rule: a pressable drawn smaller than the input's least target (`--target`) takes presses that far past
 * its frame, so a chip or segment keeps its look and still gets a full target on touch. Read it in a binding. */
export const slopFor = (frame: Frame) => Math.max(0, (token("target") - token(frame)) / 2);
/** A chip's (`control-xs`) slop. */
export const hitSlop = () => token("hit-slop");

/** A rounded thing nested in a rounded one (a tab on its island, a segment's thumb in its track, a row in a popover),
 * `inset` from its edge: its radius, so the two curves share a centre. Past the outer radius the curve would vanish, so
 * it keeps `least` (a control's softest corner). */
export const concentric = (outer: number, inset: number, least = 4) => Math.max(least, outer - inset);

/** A pill of controls (the composer at rest) and the card it grows into, from the input's tokens. Read it in a binding.
 * - `inset`: the band from its edge to its controls' frames;
 * - `radius`: half a control plus that band, so a round control at an end shares the centre of the curve round it
 *   (`concentric(radius, inset)` is the control's own half), in the pill and in the card alike;
 * - `text`: the card's text inset from its leading and top edges, as far in as a control's icon, so the text starts
 *   over the ink of the button under it. */
export const pill = {
  get inset() {
    return token("pill-inset");
  },
  get radius() {
    return token("radius-pill");
  },
  get text() {
    return token("pill-inset") + (token("control") - token("icon")) / 2;
  },
};

/** The OS's corner curve, for a rounded surface's class beside its `rounded-*` (OS axis): continuous on macOS and iOS,
 * as their own surfaces are, circular elsewhere (nsh: `corner-squircle`, docs/styling.md "Borders"). */
export const corners = continuousCorners ? "corner-squircle" : "";
