import { PanResponder, View } from "nsh";
import { hover } from "./states";

/** The least band a handle takes presses in, as nsh's split handles: its line and 4 points either side. */
const band = 9;
/** How far a screen reader's adjust moves the edge. */
const step = 24;

/**
 * The sidebar's edge: a seam `width` wide on the window's ground (the room between the sidebar and the first island, or
 * the island's gap at the window's edge while the sidebar is shut), its line in the middle, shown only under the pointer
 * or while dragged. A seam narrower than the band reaches past itself into its neighbours. It starts `top` down, under
 * the band, which stays the window's to drag. Reports the drag as it goes, so the sidebar can snap shut and reopen.
 */
export function ResizeHandle(props: {
  label: string;
  width: number;
  top?: number;
  onStart: () => void;
  onMove: (dx: number) => void;
  onEnd: () => void;
  /** A double press: back to the default size. */
  onReset?: () => void;
  /** A screen reader's increment and decrement, by `step` points. */
  onStep?: (dx: number) => void;
}) {
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => props.onStart(),
    onPanResponderMove: (_, gesture) => props.onMove(gesture.dx),
    onPanResponderRelease: () => props.onEnd(),
    onPanResponderTerminate: () => props.onEnd(),
  });
  const across = () => Math.max(band, props.width);
  return (
    <View
      {...pan.panHandlers}
      testID="sidebar-handle"
      accessibilityLabel={props.label}
      role="adjustable"
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ actionName }) => props.onStep?.(actionName === "increment" ? step : -step)}
      onPress={(event) => event.clickCount === 2 && props.onReset?.()}
      desktop={{ windowDrag: false }}
      // A drag of the edge is not a press elsewhere: it leaves the composer's editing (and its keymap) as it is, as a
      // bar's buttons do (`KeepsFocus`). Screen readers still adjust it.
      focusable={false}
      class="group z-10 cursor-col-resize items-center"
      style={{ width: across(), marginHorizontal: (props.width - across()) / 2, marginTop: props.top ?? 0 }}
    >
      <View class={`h-full w-px ${hover("group-hover:bg-ring")} group-active:bg-ring`} />
    </View>
  );
}
