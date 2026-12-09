// The dock's own small parts: the drag preview, a compact dock's header, and how much room the docks leave the conversation.
import { safeArea, Text, token, View } from "nsh";
import type { DockRegion } from "nsh/base";
import { conventions } from "../lib/traits";
import { Button, IconButton } from "../ui/button";
import { Surface } from "../ui/material";
import { bar, barRow, small } from "../ui/scale";
import { TabLabel } from "../ui/tab";
import type { Side } from "./index";
import * as icon from "../ui/icon";

export const DragPreview = (props: { title: string; icon: string }) => (
  <Surface kind="popover" class={`${small} flex-row items-center gap-1.5 rounded-(--radius-control) px-2.5`}>
    <TabLabel title={props.title} icon={props.icon} active />
  </Surface>
);

/** A compact dock's header, a bar as tall as every header (`--bar`): the right drawer runs the window's height, so it
 * starts under the status bar; both end clear of a landscape phone's side inset. */
export function CompactHeader(props: { title: string; side: Side; onClose: () => void }) {
  return (
    // The top inset as a length, not `env()`: a drawer lies over the area as an overlay, where Android's host resolves
    // `env(safe-area-inset-top)` to nothing (the panels' page had its header under the status bar so).
    <View class="border-b-(length:--hairline) border-line" style={{ paddingTop: props.side === "right" ? safeArea().top : 0 }}>
      {/* An inset and an env length: no class adds the two. */}
      <View class={`${bar} ${barRow}`} style={{ paddingRight: token("bar-inset") + safeArea().right }}>
        <Text role="header" class="line-clamp-1 flex-1 pl-(--bar-gap) text-base font-semibold text-foreground">{props.title}</Text>
        <If when={conventions.dismiss === "done"} else={<IconButton kind="bar" icon={icon.close} label="Close" onPress={props.onClose} />}>
          <Button variant="plain" size="small" label="Done" onPress={props.onClose} />
        </If>
      </View>
    </View>
  );
}

/**
 * The room the conversation keeps beside and above the docks, and the least a dock gives up for it, in points: beside a
 * side dock, the composer's controls and a readable line next to a panel's toolbar and a file's name; over the bottom
 * dock, a few lines of the reply over a few of a terminal.
 */
export const room = { center: 400, side: 280, centerHeight: 240, bottom: 160 };

/** `dock` no larger than `most` (but never below `least`), else as it is. */
export function fitted(dock: DockRegion | null | undefined, most: number, least: number) {
  const size = Math.max(least, most);
  return dock?.size != null && dock.size > size ? { ...dock, size } : dock;
}
