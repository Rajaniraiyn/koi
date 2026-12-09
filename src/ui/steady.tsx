// A pane's content that stays as it is while a glide narrows the pane (`glide`, `motion.ts`). A glide lays the new state
// out once and springs the frames to it, text set in its new lines from the first frame: a pane that widens shows its
// longer lines as its edge reveals them, but one that narrows would wrap its text short at once and leave an empty strip
// at its side until the edge caught up. Here the content keeps the width it had (at least that, so a pane that widens
// takes its new width at once, as before), the pane clipping it as its edge closes, and takes the pane's width once the
// glide settles: one new layout, under a still frame. Nothing runs per frame.
import { computed, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { holding } from "./motion";

/** `children` hold their width through a glide that narrows them. It fills its parent, as a `flex-1` view; `class` adds
 * to it (a `min-w-0` where its parent is a row). */
export function Steady(props: { class?: string; children: JSX.Element }) {
  // The width the pane was last laid out at: what its content keeps when a glide starts.
  let laid = 0;
  // While glides follow each other, the widest of their starts, so one that interrupts another narrows nothing again.
  let pinned: number | undefined;
  const width = computed(() => {
    pinned = holding() ? Math.max(pinned ?? 0, laid) : undefined;
    return pinned;
  });
  return (
    <View class={`flex-1 ${width() === undefined ? "" : "overflow-hidden"} ${props.class ?? ""}`} onLayout={({ bounds }) => (laid = bounds.size.width)}>
      <View class="flex-1" style={{ minWidth: width() }}>
        {props.children}
      </View>
    </View>
  );
}
