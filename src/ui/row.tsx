// The sidebar's lines: sessions, the workspace and machine headings over them, and free rows (Settings, a status).
// No line has a fill at rest: the sidebar shows the window's material on the desktops and the page's blur in the phone's
// drawer, and rows sit on either. Hover (a pointer's only), press and selection fill the row's own rounded shape.
import { Text, View, type ViewProps, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Glyph } from "./glyph";
import { corners, row } from "./scale";
import { focusRing, hover, press } from "./states";
import { type } from "./type";
import { cells, groundClass, os } from "../lib/traits";
import { drawer } from "./sidebar-layout";
import { windowActive } from "./title-bar";
import * as icon from "./icon";

/** The list's geometry. The gaps follow the input (the `row-gap` token): a finger's taller rows get a little more air
 * between them. */
export const list = {
  /** From the sidebar's edges to its rows, fields and cards: with a row's own padding, a label starts 16 points in,
   * the platforms' list margin, for every input and room. Its own, not the panes' gap (`--pane-inset`), which flush
   * panes set to none: the sidebar's rows keep their inset either way. */
  inset: "px-2",
  /** Every line's least height: the `row` token, dense with a pointer, 44 or 48 for a finger; it grows with large text. */
  height: row,
  radius: `rounded-(--radius-control) ${corners}`,
  /** Inside a row, before its first part and after its last. */
  padding: cells ? "pr-2" : "px-2",
  /** Between a row's columns: its mark, its label, what trails it. */
  columns: "gap-2",
  /** The mark column: an inline icon's width (`iconSize.inline`). */
  mark: "w-(--icon-sm) items-center justify-center",
  /** Between the rows of one group, so each selection and hover keeps its own shape. */
  rows: "gap-(--row-gap)",
  /** Between a list's groups (workspaces): the rhythm's gap. */
  groups: "gap-(--space-gap)",
  /** Between its sections (machines): the rhythm's section. */
  sections: "gap-(--space-section)",
};

/**
 * What a heading that sticks over a list's lines stands on: the sidebar's own ground, so it hides the lines scrolling
 * under it and is unseen at rest. Docked, that is the window's: macOS's sidebar material, drawn again under the heading
 * by an NSVisualEffectView of the same role; the theme's sidebar color elsewhere (Windows' Mica Alt, which no view can
 * draw, among them). In the stacked drawer, the page's tint.
 */
export function headingGround(): Pick<ViewProps, "class" | "macos"> {
  if (drawer()) return { class: "bg-background" };
  if (os === "macos") return { class: groundClass, macos: { backdrop: { material: "sidebar", blending: "behindWindow" } } };
  return { class: "bg-sidebar" };
}

/** The selection's fill: the OS's (`--selected`, tinted with the accent on macOS and Windows) while the window has the
 * focus, its neutral one (`--selected-inactive`) while it has not, as the system's lists turn gray. Call it while
 * rendering, where the window is known. */
export function selectionFill(): () => string {
  const active = windowActive();
  return () => (active() ? "bg-selected" : "bg-selected-inactive");
}

/** `item` a session or a free line; `group` a workspace's heading, quiet; `section` a machine's, the strongest. */
type RowKind = "item" | "group" | "section";

type RowProps = {
  label: string;
  kind?: RowKind;
  /** A leading icon in a column of an icon's width; without one the label starts at the row's edge. */
  mark?: JSX.Element;
  tone?: "strong" | "faint";
  selected?: boolean;
  /** A heading that folds what it heads: a chevron follows its label. */
  expanded?: boolean;
  /** A faint word before the label that says what kind of line it is (a draft's "Draft"). */
  lead?: string;
  /** At the row's end, inside its press: the quiet meta (an age, a state, a count). */
  trailing?: JSX.Element;
  /** A control at the row's end, outside its press; `states.reveal()` hides it at rest under a pointer. */
  action?: JSX.Element;
  onPress?: () => void;
  accessibilityLabel?: string;
  ref?: (ref: ViewRef) => void;
};

const labelClass = (props: RowProps) => {
  if (props.kind === "section") return `${type.label} font-semibold text-sidebar-foreground`;
  if (props.kind === "group") return `${type.meta} font-medium text-muted-foreground ${hover("group-hover:text-sidebar-foreground")}`;
  if (props.tone === "faint") return `${type.body} text-faint`;
  if (props.tone === "strong") return `${type.body} font-medium text-sidebar-foreground`;
  // The chosen item's label is full strength: the state lives on the row's Button (`group/item`).
  return `${type.body} text-sidebar-foreground/80 group-selected/item:text-sidebar-foreground`;
};

export function Row(props: RowProps) {
  const fill = selectionFill();
  const content = (
    <>
      <If when={cells}>
        <Text class="font-bold text-primary">{props.selected ? "▌" : " "}</Text>
      </If>
      <If when={props.mark}>
        <View class={list.mark}>{props.mark}</View>
      </If>
      <View class="min-w-0 flex-1 flex-row items-center gap-1">
        <If when={props.lead}>{(lead) => <Text class={`shrink-0 select-none ${type.meta} text-faint`}>{lead()}</Text>}</If>
        <Text class={`line-clamp-1 shrink select-none ${labelClass(props)}`}>{props.label}</Text>
        <If when={props.expanded !== undefined}>
          <Glyph icon={props.expanded ? icon.chevronDown : icon.chevronRight} role="mark" class="text-faint" />
        </If>
      </View>
      {props.trailing}
    </>
  );
  const inner = `min-w-0 flex-1 self-stretch flex-row items-center ${list.columns} ${list.padding} ${list.radius}`;
  return (
    <View ref={props.ref} testID="sidebar-row" class={`group ${list.height} min-w-0 flex-row items-center ${list.radius} ${props.selected ? fill() : hover("hover:bg-hover")}`}>
      {props.onPress ? (
        <Button
          onPress={props.onPress}
          selected={props.selected}
          expanded={props.expanded}
          accessibilityLabel={props.accessibilityLabel}
          android={press.ripple()}
          class={`group/item ${inner} ${press.tap()} ${focusRing}`}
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
  const fill = selectionFill();
  return (
    <Button
      ref={props.ref}
      onPress={props.onPress}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      android={press.ripple()}
      // The selection holds under the pointer, as `Row`'s does: `aria-selected:` outranks `hover:` (`selected:` would not).
      class={`group ${list.height} min-w-0 flex-row items-center ${list.columns} ${list.radius} ${list.padding} ${hover("hover:bg-hover")} ${press.tap()} aria-selected:${fill()} ${focusRing}`}
    >
      <If when={cells}>
        <Text class="font-bold text-primary">{props.selected ? "▌" : " "}</Text>
      </If>
      {props.children}
    </Button>
  );
}
