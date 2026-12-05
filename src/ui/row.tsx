// A sidebar row: a control's height (the theme's, a pointer's or a finger's), its
// content in a row; selected it keeps the selected fill, hovered a fainter one.
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { controlHeight } from "./scale";

export const rowHeight = controlHeight;

export function SidebarRow(props: { selected?: boolean; onPress: () => void; accessibilityLabel?: string; children: JSX.Element }) {
  return (
    <Button
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      class={`group ${rowHeight} min-w-0 flex-row items-center gap-2.5 rounded-(--radius-control) px-2.5 hover:bg-hover active:bg-selected selected:bg-selected focus-visible:bg-hover`}
    >
      {props.children}
    </Button>
  );
}
