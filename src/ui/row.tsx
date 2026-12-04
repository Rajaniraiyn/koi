// A sidebar row: 34 points high with a pointer (44 on touch), its content in a
// row; selected it keeps the selected fill, hovered a fainter one.
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { touch } from "../nav";

export const rowHeight = touch ? "min-h-11" : "min-h-8.5";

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
