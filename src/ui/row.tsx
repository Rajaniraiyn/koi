import { Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { focusRing, hover } from "./states";
import { terminal, touch } from "../lib/platform";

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

type RowKind = "item" | "group" | "section";

type RowProps = {
  label: string;
  kind?: RowKind;
  /** Without one the mark column stays, empty, so labels line up. */
  mark?: JSX.Element;
  tone?: "strong" | "faint";
  selected?: boolean;
  expanded?: boolean;
  /** After the label, inside the row's press. */
  trailing?: JSX.Element;
  /** A control at the row's end, outside its press; `states.revealed` hides it at rest. */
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

/** Free content on the list's geometry, without the mark column. */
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
