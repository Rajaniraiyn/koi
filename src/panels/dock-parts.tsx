// The dock's own small parts: what follows the pointer while a tab is dragged.
import { Surface } from "../ui/material";
import { small } from "../ui/scale";
import { TabLabel } from "../ui/tab";

export const DragPreview = (props: { title: string; icon: string }) => (
  <Surface kind="popover" class={`${small} flex-row items-center gap-1.5 rounded-(--radius-control) px-2.5`}>
    <TabLabel title={props.title} icon={props.icon} active />
  </Surface>
);
