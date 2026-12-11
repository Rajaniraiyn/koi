// The sidebar's lines: sessions, the workspace and machine headings over them, and free rows (Settings, a status).
// No line has a fill at rest: the sidebar shows the window's material on the desktops and the page's blur in the phone's
// drawer, and rows sit on either. Only items fill: hover (a pointer's only) a light wash, the selection a firmer one with
// a hairline round it, both the row's own rounded shape, as Rex's sidebar and Settings do. A heading never fills under
// the pointer: it shows what it can do instead (its chevron, its actions), and the press still answers.
//
// Two heights: the headings and free lines keep the dense `row`; a navigation item (a session, a draft) is the roomier
// `nav-row` and leads with a mark, so the items, the lines the eye scans for, carry the list's rhythm.
import { Text, token, View, type ViewProps, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Glyph } from "./glyph";
import { corners, navRow, row } from "./scale";
import { focusRing, hover, press, reveal } from "./states";
import { Tip } from "./button";
import { type } from "./type";
import { blurs, cells, groundClass, visualEffects, windowBackdrop } from "../lib/traits";
import { blurFilter } from "./material";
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
  /** A navigation item's (`nav-row`): a pointer's 36 (WinUI's NavigationViewItem), a finger's target. */
  item: navRow,
  radius: `rounded-(--radius-control) ${corners}`,
  /** Inside a row, before its first part and after its last. */
  padding: cells ? "pr-2" : "px-2",
  /** Between a row's columns: its mark, its label, what trails it. */
  columns: "gap-2",
  /** The mark column: at least an inline icon's width (`iconSize.inline`). */
  mark: "min-w-(--icon-sm) items-center justify-center",
  /** A navigation item's mark stands on a small rounded tile (`control-xs`), a quiet version of Rex's icon tiles: the
   * marks read as one column, and a mark drawn in thin strokes (an initial) as much as a brand's. */
  tile: `size-(--control-xs) items-center justify-center rounded-(--radius-control) ${corners} bg-hover`,
  /** The selection's edge: a thin ring of the sidebar's border, so the chosen row keeps its shape on a light material
   * where its fill alone is faint. A ring, not a border, so the selected row's content does not move off the column. */
  edge: "ring-1 ring-sidebar-border",
  /** Between the rows of one group, so each selection and hover keeps its own shape. */
  rows: "gap-(--row-gap)",
  /** Between a list's groups (workspaces): the rhythm's gap. */
  groups: "gap-(--space-gap)",
  /** Between its sections (machines): the rhythm's section. */
  sections: "gap-(--space-section)",
};

/**
 * What a heading that sticks over a list's lines stands on: the surface the sidebar is on, so it hides the lines
 * scrolling under it and is unseen at rest. The fill is never a color that merely resembles the ground: a solid
 * `background` over a translucent drawer showed as a sharp band of another tone.
 * - Docked, the ground is the window's (`traits.windowBackdrop`), by what the OS can draw (materials axis, not the OS's
 *   name): the theme's sidebar color where the window has no material (the same token the window paints, so it is
 *   exact); drawn again under the heading where a view can wear the material (macOS's sidebar `NSVisualEffectView`,
 *   `visualEffects`); where only the window can (Mica), clear.
 * - In the stacked drawer, the ground is the page's tint over a blur, not a flat color: where a backdrop blur draws
 *   (`blurs`) the heading is clear and blurs what passes under it, as Mica's does; else the page's solid tint.
 * `covering`: lines pass under it now (it sticks over them). The blur reads a token and only runs while covering, since
 * it reaches a little past the heading and at rest would haze the line under it (a selected one's tint). Read it in a
 * binding.
 */
export function headingGround(covering = true): Pick<ViewProps, "class" | "macos" | "style"> {
  const blur = () => ({ style: covering ? { backdropFilter: blurFilter(token("blur-bar")) } : undefined });
  if (drawer()) return blurs ? { class: "bg-transparent", ...blur() } : { class: "bg-background" };
  if (windowBackdrop === "none") return { class: "bg-sidebar" };
  // A view can wear the window's material again where the OS draws it per view (macOS's NSVisualEffectView, whose
  // window wears the sidebar role).
  if (visualEffects) return { class: groundClass, macos: { backdrop: { material: "sidebar", blending: "behindWindow" } } };
  // A material only the window wears (Windows' Mica): the heading is clear and blurs what passes under it.
  return { class: groundClass, ...blur() };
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
  /** A navigation item (a session, a draft): `list.item` tall, not `list.height`. */
  nav?: boolean;
  tone?: "strong" | "faint";
  selected?: boolean;
  /** A heading that folds what it heads: a chevron at its end, shown while folded, and under the pointer (or the focus)
   * while open. */
  expanded?: boolean;
  /** The hover's tooltip: a heading's full name, which its line may cut. */
  tip?: string;
  /** A faint word before the label that says what kind of line it is (a draft's "Draft"). */
  lead?: string;
  /** At the row's end, inside its press: the quiet meta (an age, a state, a count). */
  trailing?: JSX.Element;
  /** A control at the row's end, outside its press; `states.reveal()` hides it at rest under a pointer. */
  action?: JSX.Element;
  /** The action floats over the row's end instead of taking a column of its own, so a control that shows only on
   * hover leaves the title its room at rest; the trailing meta under it hides while it shows. */
  overlay?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  ref?: (ref: ViewRef) => void;
};

const labelClass = (props: RowProps) => {
  if (props.kind === "section") return `${type.label} font-semibold text-sidebar-foreground`;
  // A workspace's: small and bold, muted, a label over its items rather than a line among them.
  if (props.kind === "group") return `${type.meta} font-semibold text-muted-foreground ${hover("group-hover:text-sidebar-foreground")}`;
  if (props.tone === "faint") return `${type.body} text-faint`;
  if (props.tone === "strong") return `${type.body} font-medium text-sidebar-foreground`;
  // The chosen item's label is full strength: the state lives on the row's Button (`group/item`).
  return `${type.body} text-sidebar-foreground/80 group-selected/item:text-sidebar-foreground`;
};

export function Row(props: RowProps) {
  const fill = selectionFill();
  // A row's kind is fixed for its life: a list's cell makes its view again when its line's kind changes.
  const item = !props.kind || props.kind === "item";
  const content = (
    <>
      <If when={cells}>
        <Text class="font-bold text-primary">{props.selected ? "▌" : " "}</Text>
      </If>
      <If when={props.mark}>
        <View testID="sidebar-mark" class={props.nav && item ? list.tile : list.mark}>{props.mark}</View>
      </If>
      <View class="min-w-0 flex-1 flex-row items-center gap-1">
        <If when={props.lead}>{(lead) => <Text class={`shrink-0 select-none ${type.meta} text-faint`}>{lead()}</Text>}</If>
        <Text class={`line-clamp-1 shrink select-none ${labelClass(props)}`}>{props.label}</Text>
      </View>
      {props.trailing}
      <If when={props.expanded !== undefined}>
        <Glyph icon={props.expanded ? icon.chevronDown : icon.chevronRight} role="mark" class={`text-faint ${props.expanded ? reveal() : ""}`} />
      </If>
    </>
  );
  const inner = `min-w-0 flex-1 self-stretch flex-row items-center ${list.columns} ${list.padding} ${list.radius}`;
  const ground = () => {
    if (!item) return "";
    return props.selected ? `${fill()} ${list.edge}` : hover("hover:bg-hover");
  };
  return (
    <View
      ref={props.ref}
      testID="sidebar-row"
      tooltip={props.tip ? <Tip label={props.tip} /> : undefined}
      class={`group ${props.nav ? list.item : list.height} min-w-0 flex-row items-center ${list.radius} ${ground()}`}
    >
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
        <View class={props.overlay ? "absolute end-2 top-0 bottom-0 justify-center" : "pe-1"}>{props.action}</View>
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
