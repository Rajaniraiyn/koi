// Menus from a flat list of items, where a `separated` item starts a group: adapters over `actions.tsx`, which holds
// the rule for every surface and the one implementation. New code passes groups to `Actions`, `ActionsMenu` or
// `Picker` (`picker.tsx`).
import { Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { ChevronDown } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { focusComposer } from "../lib/focus";
import { type Action, type ActionGroup, ActionAnchor, Actions, ActionsMenu, systemItems } from "./actions";
import { Glyph, Icon } from "./glyph";
import { control, iconSize } from "./scale";
import { focusRing, hover, press } from "./states";
import { type } from "./type";

export type MenuAction<Id extends string = string> = Action<Id> & {
  /** A line above it: it starts a group. */
  separated?: boolean;
};
type Props<Id extends string> = { items: readonly MenuAction<Id>[]; onSelect: (id: Id, anchor?: ViewRef) => void };

/** The groups of a flat list: each `separated` item starts one. */
export function groupsOf<Id extends string>(items: readonly MenuAction<Id>[]): ActionGroup<Id>[] {
  const groups: Action<Id>[][] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && !item.separated) last.push(item);
    else groups.push([item]);
  }
  return groups.map((actions) => ({ actions }));
}

/** The OS's own menu (a header's, a menu bar's) from a flat list. */
export const systemMenu = <Id extends string>(items: readonly MenuAction<Id>[], onSelect: (id: Id) => void) => systemItems(groupsOf(items), onSelect);

/** `ActionsMenu` of a flat list. It refocuses the composer on close unless `refocus` says no (false, or a function of
 * the chosen id, undefined when none). */
export function Menu<Id extends string>(props: Props<Id> & {
  trigger: JSX.Element;
  accessibilityLabel: string;
  placement?: "top" | "bottom";
  onOpen?: () => void;
  onClose?: () => void;
  refocus?: boolean | ((chosen: Id | undefined) => boolean);
}) {
  const refocus = (chosen: Id | undefined) => (typeof props.refocus === "function" ? props.refocus(chosen) : props.refocus !== false);
  return (
    <ActionsMenu
      groups={groupsOf(props.items)}
      onSelect={props.onSelect}
      trigger={props.trigger}
      accessibilityLabel={props.accessibilityLabel}
      placement={props.placement}
      onOpen={props.onOpen}
      onClose={(chosen) => {
        props.onClose?.();
        if (refocus(chosen)) focusComposer();
      }}
    />
  );
}

/** `Actions` around `children`, from a flat list. */
export function ContextMenu<Id extends string>(props: Props<Id> & { title?: string; children: JSX.Element }) {
  return (
    <Actions groups={groupsOf(props.items)} onSelect={props.onSelect} title={props.title}>
      {props.children}
    </Actions>
  );
}

/** A menu's or picker's trigger. Inside `ActionsMenu` it is the anchor its choices hear; `ref` exposes it to anything
 * else that points at it. With `onPress` it is a button of its own (a `Picker`'s, which opens itself), else the
 * menu around it takes its presses. Its icon follows the role it plays: inline beside a label, an icon button's alone,
 * a bar's with `kind="bar"` (as `IconButton`'s). */
export function MenuTrigger(props: { label?: string; icon?: string; iconClass?: string; accessibilityLabel: string; kind?: "control" | "bar"; chevron?: boolean; tooltip?: JSX.Element; class?: string; onPress?: () => void; ref?: (ref: ViewRef) => void; children?: JSX.Element }) {
  const anchor = ActionAnchor();
  const iconOnly = () => !props.label && !props.children;
  // Alone, its icon is an icon button's and so is its frame (a full target); labelled, it gives way to its row. It stays
  // pressed while what it opened is open (nsh gives a menu's or popover's trigger `aria-expanded:`), so the surface
  // reads as its own (nsh's guides: "a button that owns a menu must remain visibly pressed or open").
  const look = () =>
    `group ${control} ${iconOnly() ? "" : "min-w-0 shrink"} flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-2 ${hover("hover:bg-hover")} ${press.tap()} ${press.give} aria-expanded:bg-selected ${focusRing} ${props.class ?? ""}`;
  const iconSizeOf = () => (props.kind === "bar" ? iconSize.bar : iconOnly() ? iconSize.control : iconSize.inline);
  const content = () => (
    <>
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSizeOf()} class={props.iconClass ?? `text-muted-foreground ${hover("group-hover:text-foreground")}`} />}</If>
      <If when={props.label}>{(label) => <Text class={`line-clamp-1 shrink select-none ${type.label} font-medium text-foreground`}>{label()}</Text>}</If>
      {props.children}
      <If when={props.chevron}>
        <Glyph icon={ChevronDown} role="mark" class="text-faint" />
      </If>
    </>
  );
  const ref = (view: ViewRef) => (anchor?.(view), props.ref?.(view));
  const onPress = props.onPress;
  if (onPress)
    return (
      <Button ref={ref} onPress={onPress} accessibilityLabel={props.accessibilityLabel} tooltip={props.tooltip} android={press.ripple()} class={look()}>
        {content()}
      </Button>
    );
  return (
    <View ref={ref} role="button" accessibilityLabel={props.accessibilityLabel} tooltip={props.tooltip} desktop={{ windowDrag: false }} android={press.ripple()} class={look()}>
      {content()}
    </View>
  );
}
