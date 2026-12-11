// The room the app has, measured: the window's, or a region's that measured itself. Layout decides by room, never by
// device: a narrow desktop window and a phone share the stacked layout, an unfolded foldable or a phone in DeX gets the
// wide one, and each follows the window live (a fold, a snap, a rotation).
//
// Two levels, each deciding its own things:
// - The window decides what overlays the whole surface: the structure (one pane and a drawer, or panes side by side),
//   whether a surface opens as a bottom sheet or anchored (`ui/surface.ts`), dialogs, drawers and toasts. Read
//   `windowClass()`, `structure()`, `stacked()` and `short()`.
// - The container decides content: chips, labels, grids, inline or stacked rows, the density inside a pane. Read
//   `room()` (a `Region`'s, else the window's) for logic, or mark the part `@container/<name>` and use
//   `@max-narrow/<name>:`/`@max-medium/<name>:` classes for looks, which nsh resolves in the layout's own frame.
//   Never use window breakpoints (`medium:`, `expanded:`) inside a `Region`: they read the window.
//
// The classes are Material's window size classes, each axis on its own ladder:
// - width: compact < 600, medium < 840, expanded < 1200, large; nsh.json's `tailwind.breakpoints` (`medium`,
//   `expanded`, `large`), which the `medium:`/`expanded:`/`large:` variants read, and the same names as its container
//   sizes;
// - height: compact < 480, medium < 900, expanded (there are no height variants, so the lines live here).
// On iOS and iPadOS UIKit's size classes decide compact against regular (an iPhone on its side is compact on both axes
// but on the largest models), so Koi agrees with the system's own adaptive presentations; the points split regular
// into the finer classes.
// The width owns the structure and the height owns the chrome (bar heights, large titles, the composer's cap, bars
// giving way to the soft keyboard). A compact height demotes the structure one width class: two panes are not
// practical in a short room (a phone on its side, about 852×393, gets one pane and the drawer).
// Leaving a class upward takes `settle` more than its line, so a resize that hovers on a line does not swap the layout
// (and remount what it holds) at every step. The `medium:` class applies at 600 while `stacked()` lets go only past the
// band, so classes only tweak a look inside one layout; the layout itself stays on these signals.
import { computed, context, horizontalSizeClass, keyboardFrame, locale, signal, split, verticalSizeClass, View, windowSize, type Accessor, type Size, type ViewProps } from "nsh";
import app from "../../nsh.json";
import { softKeyboard } from "../lib/input";
import { keyboardResizesWindow, uiKitSizeClasses } from "../lib/traits";

const widthClasses = ["compact", "medium", "expanded", "large"] as const;
const heightClasses = ["compact", "medium", "expanded"] as const;
type WidthClass = (typeof widthClasses)[number];
type HeightClass = (typeof heightClasses)[number];

/** The room along each axis: `width` decides the structure, `height` how much chrome fits (a phone on its side, a
 * short window). */
export interface Space {
  width: WidthClass;
  height: HeightClass;
}

/** Leaving a class upward takes this much more than its line. */
const settle = 24;

/** Where each width class starts: nsh.json's breakpoints of the same names. */
export const widths = { medium: app.tailwind.breakpoints.medium, expanded: app.tailwind.breakpoints.expanded, large: app.tailwind.breakpoints.large } as const;
/** Where each height class starts: Material's. */
export const heights = { medium: 480, expanded: 900 } as const;
/** Narrower than this is compact. */
export const compactWidth = widths.medium;

/**
 * The few parts whose logic (not only their look) follows their own width against a threshold of their own, all here so
 * the app's width thresholds live in one module. Each is a part's own room, never the window's: inside a `Region` or a
 * pane, a window breakpoint would be wrong. A part whose look alone follows its width uses a container query
 * (`@container`, `@max-narrow:`) instead, which nsh resolves natively in the layout's own frame.
 */
export const ownWidths = {
  /** The composer's card: under it the composer rests as a pill and its chips go compact. */
  composer: 480,
  /** Settings' panes: under it the list of pages shows as icons (a small window or a tablet's narrow pane). */
  settingsList: 640,
  /** The launcher's tiles: a grid of two from the first, of three from the second. */
  launcherTwo: 400,
  launcherThree: 640,
  /** The changes panel: from it the file list and the diff sit side by side. */
  changesSplit: 760,
} as const;

/** The class of `length` on a ladder (`lines[i]` is where `classes[i + 1]` starts), given the one it had. */
function along<C extends string>(classes: readonly C[], lines: readonly number[], length: number, was?: C): C {
  // A first measure has no class to leave, so no band.
  const before = was === undefined ? Number.POSITIVE_INFINITY : classes.indexOf(was);
  const at = lines.findIndex((line, index) => length < line + (before <= index ? settle : 0));
  return classes[at === -1 ? lines.length : at];
}

/** Two rooms of the same classes: a resize within a class is no change of room. */
export const sameSpace = (one: Space, other: Space) => one.width === other.width && one.height === other.height;

/** The size classes of `size`, given the ones it had (for the settle band). */
export const spaceOf = (size: Size, was?: Space): Space => ({
  width: along(widthClasses, [widths.medium, widths.expanded, widths.large], size.width, was?.width),
  height: along(heightClasses, [heights.medium, heights.expanded], size.height, was?.height),
});

/** `measured`, raised to medium where UIKit calls the axis regular, compact where it calls it compact. */
const byUiKit = <C extends string>(classes: readonly C[], measured: C, uiKit: "compact" | "regular"): C =>
  uiKit === "compact" ? classes[0] : classes[Math.max(1, classes.indexOf(measured))];

/** The classes of `size`, given the ones it had: measured, and UIKit's where it decides. */
function classify(size: Size, was?: Space): Space {
  const measured = spaceOf(size, was);
  if (!uiKitSizeClasses) return measured;
  return { width: byUiKit(widthClasses, measured.width, horizontalSizeClass()), height: byUiKit(heightClasses, measured.height, verticalSizeClass()) };
}

/** The window's room, following its size live. */
export const windowClass: Accessor<Space> = computed((was) => classify(windowSize(), was), { equals: sameSpace });

/** The window is short: bars and headers give their room to the content. It is the window as it is, so a soft keyboard
 * that takes its height makes it short (the bars give way to it); the structure does not follow that (`layoutClass`). */
export const short = computed(() => windowClass().height === "compact");

/**
 * The window's size without the soft keyboard's doing, where the OS resizes the window for it (`keyboardResizesWindow`):
 * a keyboard rising under a 1100x800 unfolded foldable leaves it 1100x450, which is no phone on its side, so the layout
 * (sidebar beside the page, or a drawer) must not flip as the keyboard comes and goes: it would remount the page while
 * the keyboard, or a sheet that waits on it, animates. While the keyboard is up and the width is the same, the size is
 * held as it was; a width that changes (a rotation, a fold) is a real resize and takes the window's.
 */
const layoutSize = computed<Size>((was) => {
  const size = windowSize();
  return was && keyboardFrame().height > softKeyboard && size.width === was.width ? was : size;
}, { equals: (one, other) => one.width === other.width && one.height === other.height });
const layoutClass: Accessor<Space> = keyboardResizesWindow ? computed((was) => classify(layoutSize(), was), { equals: sameSpace }) : windowClass;

/** The width class the structure follows: the window's, one class down in a short room. */
export const structure: Accessor<WidthClass> = computed(() => {
  const { width, height } = layoutClass();
  return height === "compact" ? widthClasses[Math.max(0, widthClasses.indexOf(width) - 1)] : width;
});

/** One pane at a time, the sidebar in a drawer: a compact structure, or a medium one in a short room (a phone on its
 * side), whose height cannot spare a docked sidebar beside the content as a tall medium window's can. Replaces every
 * layout `phone`. */
export const stacked = computed(() => structure() === "compact" || (layoutClass().height === "compact" && structure() === "medium"));

/** Scripts written from right to left, and the languages written in one when the tag names no script. */
const rtlScripts = new Set(["Adlm", "Arab", "Hebr", "Mand", "Nkoo", "Rohg", "Samr", "Syrc", "Thaa"]);
const rtlLanguages = new Set(["ar", "ckb", "dv", "fa", "he", "iw", "ks", "ps", "sd", "ug", "ur", "yi"]);

/** The layout runs from right to left: nsh lays the surface out in the user's language's direction, so what moves
 * along it (a drawer's swipe, a page's slide) mirrors with it. */
export const rightToLeft = computed(() => {
  const [language = "", ...rest] = locale().split(/[-_]/);
  const script = rest.find((part) => part.length === 4);
  return script ? rtlScripts.has(script.charAt(0).toUpperCase() + script.slice(1).toLowerCase()) : rtlLanguages.has(language.toLowerCase());
});

const Nearest = context<Accessor<Space>>(windowClass);

/**
 * A view that measures itself and gives what it renders its own room: `room()` and `compact()` inside it read its
 * size, not the window's (a dock, a split pane, a card). Until it is laid out it reports the room around it.
 */
export function Region(props: ViewProps) {
  const [own, rest] = split(props, ["onLayout", "children"]);
  const around = Nearest();
  const size = signal<Size>();
  const space = computed<Space>((was) => {
    const measured = size();
    return measured ? spaceOf(measured, was) : around();
  }, { equals: sameSpace });
  return (
    <Nearest.Provider value={space}>
      <View
        {...rest}
        onLayout={(e) => {
          size.set(e.bounds.size);
          own.onLayout?.(e);
        }}
      >
        {own.children}
      </View>
    </Nearest.Provider>
  );
}

/** The nearest `Region`'s room (else the window's), both axes. Call it in a component's body; read it in bindings. */
export function room(): Accessor<Space> {
  return Nearest();
}

/** Whether the nearest `Region` (else the window) is narrow. Call it in a component's body; read it in bindings. */
export function compact(): Accessor<boolean> {
  const space = Nearest();
  return () => space().width === "compact";
}
