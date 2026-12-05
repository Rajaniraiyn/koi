// A sidebar row: a control's height (the theme's, a pointer's or a finger's), its
// content in a row; selected it keeps the selected fill, hovered a fainter one.
// A terminal draws the row the keyboard is on reversed, so a selected row there
// also leads with a bar in the primary color, to read apart from it.
import { Text } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { terminal } from "./glyph";
import { controlHeight } from "./scale";

export const rowHeight = controlHeight;

export function SidebarRow(props: { selected?: boolean; onPress: () => void; accessibilityLabel?: string; children: JSX.Element }) {
  return (
    <Button
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      class={`group ${rowHeight} min-w-0 flex-row items-center gap-2.5 rounded-(--radius-control) ${terminal ? "pr-2.5" : "px-2.5"} hover:bg-hover active:bg-selected selected:bg-selected focus-visible:bg-hover`}
    >
      <If when={terminal}>
        <Text class="font-bold text-primary">{props.selected ? "▌" : " "}</Text>
      </If>
      {props.children}
    </Button>
  );
}
