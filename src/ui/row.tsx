// The sidebar's lists (the sessions; Settings' pages): one geometry for every
// line, from the theme's tokens, so rows, group headings, the search field,
// empty states and the foot all sit on one grid.
// - Every line is one row tall: a small control with a pointer, a touch target
//   on touch screens.
// - One inset from the sidebar's edges (the islands' own `--pane-inset`, so the
//   list's edge is as far from the sidebar's as the main pane is) and one
//   padding inside a row.
// - One radius (`--radius-control`) for every fill: rows, headings, the search
//   field, empty states, a swiped row's action.
// - A mark column, an icon wide, at every row's start, then the label column:
//   a workspace's name, its sessions' titles, "Show more", the search field's
//   text and Settings start on one line, and every state's mark (a dot, a
//   spinner, a folder) is centered in one column.
// - Rows contiguous; groups (a workspace's) a step apart, sections (a
//   machine's) a larger one: the parent's gap, never a row's margin.
// States: hover a faint fill, only under a pointer; selected the quiet
// `selected` fill and the label at full strength; pressed the selected fill;
// the keyboard's focus the ring. A terminal draws the row the keyboard is on
// reversed, so a selected row there also leads with ▌ in the primary color.
import { Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { focusRing, hover } from "./states";
import { terminal, touch } from "../lib/platform";

/** The list's geometry, as classes. */
export const list = {
  /** From the sidebar's edges to its rows, fields and cards. */
  inset: "px-(--pane-inset)",
  /** Every line's least height (it grows with large text). */
  height: touch ? "min-h-(--control-touch)" : "min-h-(--control-sm)",
  radius: "rounded-(--radius-control)",
  /** Inside a row, before its mark and after its last part. */
  padding: terminal ? "pr-2" : "px-2",
  /** Between a row's columns: its mark, its label, what trails it. */
  columns: "gap-2",
  /** The mark column: an icon's width. */
  mark: "w-(--icon) items-center justify-center",
  /** Between a list's groups (workspaces). */
  groups: "gap-3",
  /** Between its sections (machines). */
  sections: "gap-5",
};

/** How a row's label reads: a session's title (`item`), a workspace's name over its sessions (`group`), a machine's (`section`). */
export type RowKind = "item" | "group" | "section";

export type RowProps = {
  label: string;
  kind?: RowKind;
  /** In the mark column: a state's mark, a folder, an icon. Without one the column stays, empty, and the label on its line. */
  mark?: JSX.Element;
  /** An item's emphasis: `strong` (unread) in weight, `faint` (untitled, Show more) receding. */
  tone?: "strong" | "faint";
  selected?: boolean;
  /** A heading whose group is open (it folds its rows). */
  expanded?: boolean;
  /** After the label, inside the row's press: an age, a count, a state. */
  trailing?: JSX.Element;
  /** A control of its own at the row's end, outside its press (a heading's New session); `states.revealed` hides it at rest with a pointer. */
  action?: JSX.Element;
  onPress?: () => void;
  accessibilityLabel?: string;
  ref?: (ref: ViewRef) => void;
};

const labelClass = (props: RowProps) => {
  if (props.kind === "section") return "text-xs font-semibold tracking-wide text-faint";
  if (props.kind === "group") return `text-xs font-semibold ${props.selected ? "text-sidebar-foreground" : `text-muted-foreground ${hover("group-hover:text-sidebar-foreground")}`}`;
  if (props.tone === "faint") return "text-sm text-faint";
  return `text-sm ${props.tone === "strong" ? "font-medium text-sidebar-foreground" : props.selected ? "text-sidebar-foreground" : "text-sidebar-foreground/85"}`;
};

/** A line of the list: its mark, its label and what trails it, pressable or not, with an action of its own at the end. */
export function Row(props: RowProps) {
  const content = (
    <>
      <If when={terminal}>
        <Text class="font-bold text-primary">{props.selected ? "▌" : " "}</Text>
      </If>
      <View class={list.mark}>{props.mark}</View>
      <Text class={`line-clamp-1 flex-1 ${labelClass(props)}`}>{props.label}</Text>
      {props.trailing}
    </>
  );
  const inner = `min-w-0 flex-1 self-stretch flex-row items-center ${list.columns} ${list.padding} ${list.radius}`;
  return (
    <View ref={props.ref} class={`group ${list.height} min-w-0 flex-row items-center ${list.radius} ${props.selected ? "bg-selected" : hover("hover:bg-hover")}`}>
      {props.onPress ? (
        <Button
          onPress={props.onPress}
          selected={props.selected}
          expanded={props.expanded}
          accessibilityLabel={props.accessibilityLabel}
          class={`${inner} active:bg-selected ${focusRing}`}
        >
          {content}
        </Button>
      ) : (
        <View accessibilityLabel={props.accessibilityLabel} class={inner}>
          {content}
        </View>
      )}
      <If when={props.action}>
        <View class="pr-1">{props.action}</View>
      </If>
    </View>
  );
}

/** A row of free content (an icon, a label, a shortcut) on the list's geometry, without the mark column: Settings' pages. */
export function SidebarRow(props: { selected?: boolean; onPress: () => void; accessibilityLabel?: string; ref?: (ref: ViewRef) => void; children: JSX.Element }) {
  return (
    <Button
      ref={props.ref}
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      class={`group ${list.height} min-w-0 flex-row items-center ${list.columns} ${list.radius} ${list.padding} ${hover("hover:bg-hover")} active:bg-selected selected:bg-selected ${focusRing}`}
    >
      <If when={terminal}>
        <Text class="font-bold text-primary">{props.selected ? "▌" : " "}</Text>
      </If>
      {props.children}
    </Button>
  );
}
