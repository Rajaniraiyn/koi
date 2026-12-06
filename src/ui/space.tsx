// The room the app has, measured: the window's, or a region's that measured itself. Layout decides by room, never by
// device: a narrow desktop window and a phone share the stacked layout, an unfolded foldable, a phone in DeX or a wide
// phone in landscape gets the wide one, and each follows the window live (a fold, a snap, a rotation).
// One threshold per axis, the theme's `compact-width` and `compact-height`, read here and nowhere else.
import { computed, context, signal, split, token, View, windowSize, type Accessor, type Size, type SizeClass, type ViewProps } from "nsh";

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

const along = (length: number, threshold: number, was?: SizeClass): SizeClass => (length < threshold + (was === "compact" ? settle : 0) ? "compact" : "regular");

const sameSpace = (one: Space, other: Space) => one.width === other.width && one.height === other.height;

/** The size class of `size`, given the one it had (for the settle band). */
export const spaceOf = (size: Size, was?: Space): Space => ({
  width: along(size.width, token("compact-width"), was?.width),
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
 * A view that measures itself and gives what it renders its own room: `sizeClass()` and `compact()` inside it read its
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

/** The room of the nearest `Region` around the caller, else the window's. Call it in a component's body; read the
 * accessor in bindings. */
export const sizeClass = (): Accessor<Space> => Nearest();

/** Whether the nearest `Region` (else the window) is narrow. Call it in a component's body; read it in bindings. */
export function compact(): Accessor<boolean> {
  const space = Nearest();
  return () => space().width === "compact";
}
