// Koi's role tokens, as three layers over theme.json (which holds the desktop's with a pointer, so the built-in theme is
// what a desktop shows):
// - the OS family's (`traits.family`): its type scale, its bars and the touch sizes it names; fixed for the run;
// - the OS's (`traits.os`, under the family's): where one desktop OS's own design language differs from the family's
//   (its type, its corners, its hairline, its font and its selection); fixed for the run;
// - the input's (`input.pointer()`): target sizes, hit slop, indents and swatches, dense for a mouse, trackpad or pen,
//   the family's touch sizes for a finger; they change as the input does, so a touch laptop gets touch targets after
//   a touch and a phone with a mouse gets dense rows.
// Lengths are points. Classes read them as `h-(--control)`, `text-(length:--text-body) leading-(--leading-body)`
// (`src/ui/type.ts`, `src/ui/scale.ts`), so they follow a change natively.
import type { Pointer } from "../lib/input";
import type { Family, Os } from "../lib/traits";
import type { Mode } from "./palettes";
import type { Space } from "../ui/space";

/** The type roles, each a size and its line height. */
const typeRoles = ["body", "label", "meta", "title", "headline", "display"] as const;
export type TypeRole = (typeof typeRoles)[number];

interface FamilyTokens {
  /** Reading text: messages' chrome, rows, fields. */
  "text-body": number;
  "leading-body": number;
  /** Controls' labels: buttons, menu items, segments. */
  "text-label": number;
  "leading-label": number;
  /** Secondary text: details, times, captions, section labels. */
  "text-meta": number;
  "leading-meta": number;
  /** A bar's or panel's title. */
  "text-title": number;
  "leading-title": number;
  /** A page's or dialog's heading. */
  "text-headline": number;
  "leading-headline": number;
  /** The one large line of an empty page. */
  "text-display": number;
  "leading-display": number;
  /** The default reply and code sizes (Appearance can change both). */
  "text-prose": number;
  "text-code": number;
}

/**
 * The sizing scale: every control, icon, bar and gap names one of these, never a length of its own. The input decides
 * it (dense for a pointer, the OS's touch sizes for a finger), the family names its touch sizes, and nothing else does.
 * Touch follows Material 3 (48dp targets round 40dp buttons, 56dp bars) and Apple's HIG (44pt targets), measured
 * against ChatGPT, Claude and Gemini on Android (`/tmp/claude-1000/sweep/calibration.md`): what a finger needs is the
 * target, not the drawing, so a visible button is drawn smaller and slop tops it up. A pointer follows the density of
 * VS Code, Linear and Raycast (24-32pt controls, 16pt icons). The margins follow the window's width class as well
 * (`roomTokens`).
 */
interface TargetTokens {
  /** Frames by kind: `control` an icon button, a field, a menu item (a transparent frame, so the whole target);
   * `button` a drawn button (filled or outlined: a dialog's, an approval's), Material's 40dp inside its 48dp target;
   * `control-sm` a small button or segment; `control-xs` a chip, a badge's button, a row's trailing action. */
  control: number;
  button: number;
  "control-sm": number;
  "control-xs": number;
  /** The least a pressable answers to, however small it is drawn: what `hitSlop` tops a smaller frame up to. */
  target: number;
  /** A list row; `row-lg` a row with a detail line (settings, machines). */
  row: number;
  "row-lg": number;
  /** A navigation list's item, the sidebar's sessions and drafts (and a machine's heading, the level above them): a
   * pointer's 36, WinUI's NavigationViewItem, roomier than a dense `row` since each leads with a mark and is what the
   * eye scans for; a finger's target. A workspace's label over them keeps `row`, so the items carry the rhythm. */
  "nav-row": number;
  /** Between the rows of one list group, so each selection and hover keeps its own shape: a finger's taller rows get a
   * little more air. */
  "row-gap": number;
  /** A tree's row (a file tree): a pointer's dense rows, a finger's a little under its least target, which the tree row's own press never needs. `search` the least height of a search field (the command palette's). */
  "tree-row": number;
  search: number;
  /** How far past its frame a chip (`control-xs`) still takes a press: `(target - control-xs) / 2`. `slopFor` gives
   * any other frame's. */
  "hit-slop": number;
  /** A bar's height: the header over a page, a panel's toolbar; `bar-short` in a short room (a phone on its side, a
   * short window), where the content needs the height more. */
  bar: number;
  "bar-short": number;
  /** From a bar's edges to its first and last control, so a bar's icon sits as far in as a page's text. */
  "bar-inset": number;
  /** Between a bar's controls (none on touch, where the targets themselves space them). */
  "bar-gap": number;
  /** From a pill's edge to the control frames it holds (the composer's), so a round control in it shares the centre of
   * the pill's end, and the pill's radius is `control / 2 + pill-inset` (`scale.ts`'s `pill`). */
  "pill-inset": number;
  /** Icons by role: `icon-xs` a disclosure mark beside meta text; `icon-sm` inline with body text (a row's mark, a
   * field's); `icon` in a control (a button, an icon button); `icon-bar` in a header or toolbar; `icon-hero` an empty
   * state's one picture. */
  "icon-xs": number;
  "icon-sm": number;
  icon: number;
  "icon-bar": number;
  "icon-hero": number;
  /** The spacing rhythm: `space-inset` from a page's or card's edge to its content (the window's width class widens it,
   * `roomTokens`); `space-gap` between related parts; `space-section` between sections. */
  "space-inset": number;
  "space-gap": number;
  "space-section": number;
  /** The overlays' edges (`ui/surface.ts`): `popover-inset` from a popover's or menu's edge to its rows, a pointer's
   * dense 4 and a finger's 8 (WinUI's menus widen their padding when touch opens them, Material's lists sit 8 in);
   * `sheet-inset` from a bottom sheet's sides to its content, Material's and iOS's 16 (24 from a medium width up,
   * `roomTokens`). */
  "popover-inset": number;
  "sheet-inset": number;
  /** A tree's indent per level. */
  indent: number;
  /** A color swatch. */
  swatch: number;
}

export const familyTokens: Record<Family, FamilyTokens> = {
  // The desktops' dense scale (and a browser's in the desktop idiom, and terminals'): theme.json's values.
  desktop: {
    "text-body": 14,
    "leading-body": 20,
    "text-label": 14,
    "leading-label": 20,
    "text-meta": 12,
    "leading-meta": 16,
    "text-title": 16,
    "leading-title": 24,
    "text-headline": 20,
    "leading-headline": 28,
    "text-display": 24,
    "leading-display": 32,
    "text-prose": 14,
    "text-code": 12,
  },
  // Dynamic Type's Large sizes: Body 17/22, Footnote 13/18, Headline 17/22, Title 2 22/28, Large Title 34/41.
  ios: {
    "text-body": 17,
    "leading-body": 22,
    "text-label": 17,
    "leading-label": 22,
    "text-meta": 13,
    "leading-meta": 18,
    "text-title": 17,
    "leading-title": 22,
    "text-headline": 22,
    "leading-headline": 28,
    "text-display": 34,
    "leading-display": 41,
    "text-prose": 17,
    "text-code": 14,
  },
  // Material 3: Body Large 16/24, Label Large 14/20, Body Small 12/16, Title Large 22/28, Headline Small 24/32,
  // Display Small 36/44; the top app bar 56dp.
  android: {
    "text-body": 16,
    "leading-body": 24,
    "text-label": 14,
    "leading-label": 20,
    "text-meta": 12,
    "leading-meta": 16,
    "text-title": 22,
    "leading-title": 28,
    "text-headline": 24,
    "leading-headline": 32,
    "text-display": 36,
    "leading-display": 44,
    "text-prose": 16,
    "text-code": 13,
  },
  // A browser on a phone or tablet: no OS of its own to follow, so a readable 16-point body and Material's targets.
  touch: {
    "text-body": 16,
    "leading-body": 24,
    "text-label": 16,
    "leading-label": 24,
    "text-meta": 13,
    "leading-meta": 18,
    "text-title": 17,
    "leading-title": 24,
    "text-headline": 22,
    "leading-headline": 28,
    "text-display": 28,
    "leading-display": 34,
    "text-prose": 16,
    "text-code": 13,
  },
};

/** What one OS sets over its family's tokens: lengths (`FamilyTokens`' type roles, the radii, the hairline), the app's
 * font, and colors by mode. */
interface OsTokens {
  lengths?: Partial<FamilyTokens> & Partial<Record<"radius" | "radius-control" | "radius-pane" | "hairline", number>>;
  font?: string;
  colors?: Record<Mode, { selected: string }>;
}

/** A selection tinted with the theme's accent (the system's by default, `theme/system.ts`), at `strength` percent in
 * each mode. A window without the focus keeps theme.json's neutral `selected-inactive`, as the
 * system's lists turn gray. */
const tinted = (strength: Record<Mode, number>): OsTokens["colors"] => ({
  light: { selected: `color-mix(in srgb, var(--primary) ${strength.light}%, transparent)` },
  dark: { selected: `color-mix(in srgb, var(--primary) ${strength.dark}%, transparent)` },
});

/**
 * The desktop OSes' own tokens (OS axis). Only what differs from theme.json and the family's scale is here; phones keep
 * their family's, and Linux is one neutral baseline across GNOME, KDE and tiling desktops (the system's UI font,
 * theme.json's neutral selection and radii), not any one desktop's look.
 * - macOS, Apple's HIG ("Typography", macOS built-in text styles): Body 13/16, Headline 13/16, Subheadline 11/14,
 *   Title 3 15/20, Title 2 17/22, Title 1 22/26; hairlines one device pixel on a Retina screen (half a point; nsh draws
 *   at least a pixel on a 1x screen, docs/layout.md); continuous corners (`traits.continuousCorners`); the selection
 *   tinted with the accent while the window is key, gray when it is not (AppKit's emphasized and unemphasized
 *   selection); theme.json's radii, 8-point controls and selections in 10-point overlays and 12-point panes, rounder
 *   than Fluent's as AppKit's are, so it sets none of its own.
 * - Windows, Fluent 2 ("Typography": Body 14/20, Caption 12/16, as the family's already; "Geometry", Windows 11's
 *   corners): Segoe UI Variable; 4 points round in-page controls (buttons, list backplates), 8 round top-level surfaces
 *   (windows, flyouts, dialogs, cards); the selection tinted with the accent, as File Explorer's, gray without the focus.
 * - Linux: 6-point controls in 10- and 12-point surfaces (theme.json's), the rest the family's.
 */
export const osTokens: Partial<Record<Os, OsTokens>> = {
  macos: {
    lengths: {
      "text-body": 13,
      "leading-body": 16,
      "text-label": 13,
      "leading-label": 16,
      "text-meta": 11,
      "leading-meta": 14,
      "text-title": 15,
      "leading-title": 20,
      "text-headline": 17,
      "leading-headline": 22,
      "text-display": 22,
      "leading-display": 26,
      hairline: 0.5,
    },
    colors: tinted({ light: 18, dark: 28 }),
  },
  windows: {
    lengths: { "radius-control": 4, radius: 8, "radius-pane": 8 },
    font: "Segoe UI Variable Text, Segoe UI",
    colors: tinted({ light: 14, dark: 22 }),
  },
  linux: { lengths: { "radius-control": 6 } },
};

/** A mouse, trackpad or pen: the desktops' dense scale on every OS. */
const pointerTargets: TargetTokens = {
  control: 32,
  button: 32,
  "control-sm": 28,
  "control-xs": 24,
  target: 24,
  row: 28,
  "row-lg": 44,
  "nav-row": 36,
  "row-gap": 2,
  "tree-row": 28,
  search: 48,
  "hit-slop": 0,
  bar: 40,
  "bar-short": 32,
  "bar-inset": 8,
  "bar-gap": 4,
  "pill-inset": 4,
  "icon-xs": 12,
  "icon-sm": 14,
  icon: 16,
  "icon-bar": 16,
  "icon-hero": 32,
  "space-inset": 12,
  "space-gap": 12,
  "space-section": 24,
  "popover-inset": 4,
  "sheet-inset": 16,
  indent: 16,
  swatch: 24,
};

/** A finger's sizes by family: the least target (Material's 48dp, Apple's 44pt, and 44 on a desktop's touch screen),
 * the drawn button inside it (Material's 40dp, Apple's 36pt rounded buttons), and the bars (Material's 56dp app bar,
 * 48 short; iOS's 44pt navigation bar; a touch screen desktop's 48). */
const touchSizes: Record<Family, { target: number; button: number; bar: number; short: number }> = {
  desktop: { target: 44, button: 36, bar: 48, short: 44 },
  ios: { target: 44, button: 36, bar: 44, short: 44 },
  android: { target: 48, button: 40, bar: 56, short: 48 },
  touch: { target: 48, button: 40, bar: 56, short: 48 },
};

/** A finger: full targets for what has no drawn frame (icon buttons, fields, rows), smaller drawings for what has one
 * (a button, a segment, a chip), which keep their look and take the rest as hit slop. Icons are drawn a step under
 * Material's 24dp box (Lucide's lines fill more of it than Material Symbols do, measured as ink): ChatGPT's, Claude's
 * and Gemini's bar icons ink 17-19dp, Lucide's at 22 inks 18-20. */
const touchTargets = (family: Family): TargetTokens => {
  const { target, button, bar, short } = touchSizes[family];
  const chip = 32;
  const iconBar = 22;
  return {
    control: target,
    button,
    "control-sm": 36,
    "control-xs": chip,
    target,
    row: target,
    "row-lg": 56,
    "nav-row": target,
    "row-gap": 4,
    "tree-row": 40,
    search: 52,
    "hit-slop": (target - chip) / 2,
    bar,
    "bar-short": short,
    // The bar's first icon lines up with the page's 16-point margin: the inset plus the target's padding round the icon.
    "bar-inset": Math.max(0, 16 - (target - iconBar) / 2),
    "bar-gap": 0,
    "pill-inset": 4,
    "icon-xs": 14,
    "icon-sm": 16,
    icon: 20,
    "icon-bar": iconBar,
    "icon-hero": 36,
    "space-inset": 16,
    "space-gap": 12,
    "space-section": 24,
    "popover-inset": 8,
    "sheet-inset": 16,
    indent: 20,
    swatch: 32,
  };
};

export const targetTokens = (family: Family, pointer: Pointer): TargetTokens => (pointer === "touch" ? touchTargets(family) : pointerTargets);

/** The window's room over the input's scale (`scale`: the input's targets, after Appearance's density):
 * - its width: Material's margins, 16dp in a compact window and 24dp from medium up, for a finger; a pointer's dense 12
 *   either way (a desktop's panes keep their own insets); a sheet's sides the same 16 and 24 for any input, as only a
 *   hand on the glass opens one;
 * - its height: in a short room (a phone on its side, a short window) every bar takes the short height, so headers read
 *   `--bar` alone and follow the room as a class. */
export const roomTokens = (room: Space, pointer: Pointer, scale: TargetTokens): Partial<TargetTokens> => ({
  ...(pointer === "touch" && room.width !== "compact" ? { "space-inset": 24 } : {}),
  ...(room.width !== "compact" ? { "sheet-inset": 24 } : {}),
  ...(room.height === "compact" ? { bar: scale["bar-short"] } : {}),
});

/** Appearance's compact density, with a pointer only: a finger keeps its targets. */
export const compactTargets: Partial<TargetTokens> = { control: 28, button: 28, "control-sm": 24, "control-xs": 20, row: 24, "row-lg": 40, "nav-row": 30, bar: 36, "bar-short": 28 };

/** Tokens as theme variables (lengths in `px`, which nsh reads as points). */
export const asVars = (tokens: Partial<Record<string, number>>): Record<string, string> => {
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens)) if (value !== undefined) vars[name] = `${value}px`;
  return vars;
};
