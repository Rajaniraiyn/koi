import { PanResponder, View } from "nsh";
import { hover } from "./states";

/** Reports the drag as it goes (not only at its end), so the sidebar can snap shut and reopen. `gap`: the sidebar is shut and the handle is the pane's inset at the window's edge. */
export function ResizeHandle(props: { label: string; gap?: boolean; onStart: () => void; onMove: (dx: number) => void; onEnd: () => void }) {
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => props.onStart(),
    onPanResponderMove: (_, gesture) => props.onMove(gesture.dx),
    onPanResponderRelease: () => props.onEnd(),
    onPanResponderTerminate: () => props.onEnd(),
  });
  return (
    <View
      {...pan.panHandlers}
      accessibilityLabel={props.label}
      desktop={{ windowDrag: false }}
      class={`group z-10 cursor-col-resize items-center ${props.gap ? "w-(--pane-inset)" : "-mx-1 w-2"}`}
    >
      <View class={`h-full w-px ${hover("group-hover:bg-ring")} group-active:bg-ring`} />
    </View>
  );
}
