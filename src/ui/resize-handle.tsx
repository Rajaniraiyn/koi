// The edge a sidebar is resized by: a band a little wider than its hairline,
// with the resize cursor, that reports a drag as it goes (so the sidebar can
// snap shut past its smallest width and open again as the drag comes back, as
// VS Code's does), not only once it ends as `ResizablePanelGroup` does.
import { PanResponder, View } from "nsh";
import { hover } from "./states";

/** `gap`: the sidebar is shut, and the handle is the gap at the window's edge (the pane's inset) a drag opens it from. */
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
