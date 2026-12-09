// The room the app has, measured: the window's, or a region's that measured itself. Layout decides by room, never by
// device: a narrow desktop window and a phone share the stacked layout, an unfolded foldable, a phone in DeX or a wide
// phone in landscape gets the wide one, and each follows the window live (a fold, a snap, a rotation).
// One threshold per axis, read here and nowhere else in JS: the width's is nsh.json's `medium` breakpoint (Material 3's
// compact/medium line, 600), the same value the `medium:` class variant reads, so classes and `stacked()` share it; the
// height's is the theme's `compact-height` (there are no height variants).
// Widening through [600, 624) the two disagree: `medium:` applies at 600, `stacked()` lets go only past the settle band.
// So structure (the drawer or the sidebar, a dock or a page, a sheet or a popover) stays on `stacked()`, room tokens go
// through `roomTokens` (fed by the same hysteretic class), and `medium:`/`expanded:` classes only tweak a look inside one
// layout. Never use them inside a `Region`: breakpoints read the window. There the same line is the theme's `medium`
// container size: a part whose look alone follows its room marks it `@container/<name>` and reads `@max-medium/<name>:`,
// which nsh resolves in the layout's own frame; `compact()` stays for what the room decides beyond a look.
import { computed, context, signal, split, token, View, windowSize, type Accessor, type Size, type SizeClass, type ViewProps } from "nsh";
import app from "../../nsh.json";

export type { SizeClass };

/** The room along each axis: `width` decides stacked or side by side, `height` how much chrome fits (a phone in
 * landscape, a short window). */
export interface Space {
  width: SizeClass;
  height: SizeClass;
}

/** Leaving compact takes this much more than the threshold, so a resize that hovers on it does not swap the layout
 * (and remount what it holds) at every step. */
const settle = 24;

/** Narrower than this is compact: nsh.json's `medium` breakpoint. */
export const compactWidth = app.tailwind.breakpoints.medium;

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

const along = (length: number, threshold: number, was?: SizeClass): SizeClass => (length < threshold + (was === "compact" ? settle : 0) ? "compact" : "regular");

const sameSpace = (one: Space, other: Space) => one.width === other.width && one.height === other.height;

/** The size class of `size`, given the one it had (for the settle band). */
export const spaceOf = (size: Size, was?: Space): Space => ({
  width: along(size.width, compactWidth, was?.width),
  height: along(size.height, token("compact-height"), was?.height),
});

/** The window's room, following its size live. */
export const windowClass: Accessor<Space> = computed((was) => spaceOf(windowSize(), was), { equals: sameSpace });

/** The window is too narrow for panes side by side: one pane at a time, the sidebar in a drawer. Replaces every layout
 * `phone`. */
export const stacked = computed(() => windowClass().width === "compact");
/** The window is short: bars and headers give their room to the content. */
export const short = computed(() => windowClass().height === "compact");

const Nearest = context<Accessor<Space>>(windowClass);

/**
 * A view that measures itself and gives what it renders its own room: `compact()` inside it reads its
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

/** Whether the nearest `Region` (else the window) is narrow. Call it in a component's body; read it in bindings. */
export function compact(): Accessor<boolean> {
  const space = Nearest();
  return () => space().width === "compact";
}
