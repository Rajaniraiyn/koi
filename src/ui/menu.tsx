// Menus: `Menu` drops down from its trigger, `ContextMenu` opens on a row
// (right-click on the desktops, long press on touch). One popup and item look:
// a bordered popover surface with a soft shadow, rows with an icon, and for a
// choice of one, a check on the chosen row and what each choice does under it.
// `MenuTrigger` is the button that opens a menu: an icon, a label, a chevron.
import { Text, View } from "nsh";
import { ContextMenu as BaseContextMenu, Menu as BaseMenu, MenuItem, MenuSeparator } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, ChevronDown } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { control, controlHeight, iconSize } from "./scale";

export type MenuAction<Id extends string = string> = {
  id: Id;
  label: string;
  icon?: string;
  /** What it does, under its label. */
  detail?: string;
  destructive?: boolean;
  /** One choice of a group: whether it is the chosen one. */
  checked?: boolean;
  /** A line above it, between groups. */
  separated?: boolean;
  /** What screen readers (and tests) call it, when not its label. */
  accessibilityLabel?: string;
};
type Props<Id extends string> = { items: readonly MenuAction<Id>[]; onSelect: (id: Id) => void };

const popupClass = "min-w-48 max-w-80 rounded-lg border border-border bg-popover p-1 shadow-lg";

const Items = <Id extends string>(props: Props<Id>) => (
  <Each of={props.items}>
    {(item) => (
      <>
        <If when={item().separated}>
          <MenuSeparator class="mx-1 my-1 h-px bg-border" />
        </If>
        <MenuItem
          onSelect={() => props.onSelect(item().id)}
          destructive={item().destructive}
          checked={item().checked}
          role={item().checked === undefined ? undefined : "menuitemradio"}
          accessibilityLabel={item().accessibilityLabel ?? item().label}
          class={`group ${controlHeight} flex-row items-center gap-2.5 rounded-md px-2 py-1 hover:bg-accent focus:bg-accent data-destructive:hover:bg-down-tint data-destructive:focus:bg-down-tint`}
        >
          <If when={item().icon}>
            {(icon) => <Icon icon={icon()} size={iconSize.base} class="text-muted-foreground group-data-destructive:text-destructive" />}
          </If>
          <View class="min-w-0 flex-1">
            <Text class="text-sm text-popover-foreground group-data-destructive:text-destructive">{item().label}</Text>
            <If when={item().detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
          </View>
          <If when={item().checked}>
            <Icon icon={Check} size={iconSize.small} class="text-foreground" />
          </If>
        </MenuItem>
      </>
    )}
  </Each>
);

export const Menu = <Id extends string>(props: Props<Id> & { trigger: JSX.Element; placement?: "top" | "bottom" }) => (
  <BaseMenu trigger={props.trigger} placement={props.placement} offset={6} popupClass={popupClass}>
    <Items {...props} />
  </BaseMenu>
);

export const ContextMenu = <Id extends string>(props: Props<Id> & { children: JSX.Element }) => (
  <BaseContextMenu disabled={props.items.length === 0} trigger={props.children} margin={8} popupClass={popupClass}>
    <Items {...props} />
  </BaseContextMenu>
);

/** What opens a menu or popover: an icon, an optional label and a chevron, quiet until hovered. */
export const MenuTrigger = (props: { label?: string; icon?: string; iconClass?: string; accessibilityLabel: string; chevron?: boolean; children?: JSX.Element }) => (
  <View
    role="button"
    accessibilityLabel={props.accessibilityLabel}
    desktop={{ windowDrag: false }}
    class={`group ${control} min-w-0 shrink flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-2 hover:bg-hover active:bg-selected`}
  >
    <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.small} class={props.iconClass ?? "text-muted-foreground group-hover:text-foreground"} />}</If>
    <If when={props.label}>{(label) => <Text class="line-clamp-1 shrink text-sm font-medium text-foreground">{label()}</Text>}</If>
    {props.children}
    <If when={props.chevron}>
      <Icon icon={ChevronDown} size={iconSize.tiny} class="text-faint" />
    </If>
  </View>
);
