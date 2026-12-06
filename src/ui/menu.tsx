import { context, Text, View, type ViewRef } from "nsh";
import { ContextMenu as BaseContextMenu, Menu as BaseMenu, MenuButton, type MenuButtonItem, MenuItem, MenuSeparator } from "nsh/base";
import { isAvailable as hasSystemMenus, Menu as SystemMenu, type MenuItem as SystemMenuItem } from "nsh/desktop";
import { Icon } from "nsh-icon";
import { Check, ChevronDown } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { focusComposer } from "../app/focus";
import { Glyph } from "./glyph";
import { control, controlHeight, iconSize } from "./scale";
import { focusRing, hover } from "./states";
import { mobile, terminal } from "../lib/platform";

/** `desktop`: the OS pops up its own menu; `touch`: the system builds it from items (iOS, Android); `drawn`: nsh draws it (web, terminal). */
export const menuKind: "desktop" | "touch" | "drawn" = hasSystemMenus ? "desktop" : mobile ? "touch" : "drawn";

export type MenuAction<Id extends string = string> = {
  id: Id;
  label: string;
  /** Lucide's icon: drawn menus', the desktops' and Android's. */
  icon?: string;
  /** An SF Symbol, for iOS's system menus. */
  symbol?: string;
  /** What it does, under its label (drawn menus only). */
  detail?: string;
  destructive?: boolean;
  /** One choice of a group: whether it is the chosen one. */
  checked?: boolean;
  /** A line above it, between groups. */
  separated?: boolean;
  /** What screen readers (and tests) call it, when not its label. */
  accessibilityLabel?: string;
};
type OnSelect<Id extends string> = (id: Id, anchor?: ViewRef) => void;
type Props<Id extends string> = { items: readonly MenuAction<Id>[]; onSelect: OnSelect<Id> };

const Anchor = context<((ref: ViewRef) => void) | undefined>(undefined);

const popupClass = "min-w-48 max-w-80 rounded-(--radius) border border-border bg-popover p-1 shadow-lg";

const Items = <Id extends string>(props: { items: readonly MenuAction<Id>[]; onSelect: (id: Id) => void }) => (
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
          class={`group ${controlHeight} flex-row items-center gap-2.5 rounded-(--radius-control) px-2 py-1 ${hover("hover:bg-accent data-destructive:hover:bg-down-tint")} focus:bg-accent data-destructive:focus:bg-down-tint`}
        >
          <If when={item().icon}>
            {(icon) => <Icon icon={icon()} size={iconSize.base} class="text-muted-foreground group-data-destructive:text-destructive" />}
          </If>
          <View class="min-w-0 flex-1">
            <Text class={`text-sm text-popover-foreground group-data-destructive:text-destructive ${terminal && item().checked ? "font-bold" : ""}`}>{item().label}</Text>
            <If when={item().detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
          </View>
          <If when={item().checked}>
            <Glyph icon={Check} size={iconSize.small} class="text-foreground" />
          </If>
        </MenuItem>
      </>
    )}
  </Each>
);

const svgUri = "data:image/svg+xml,";
/** Android's system menus draw SVG, not URIs; iOS takes SF Symbols' names instead. */
const svgOf = (icon: string | undefined) => (icon?.startsWith(svgUri) ? decodeURIComponent(icon.slice(svgUri.length)) : undefined);

/** Each run between separators is a section; a section is a single choice when all its items are checkable. */
function touchItems<Id extends string>(items: readonly MenuAction<Id>[]): MenuButtonItem[] {
  const sections: MenuAction<Id>[][] = [];
  for (const item of items) {
    const last = sections.at(-1);
    if (last && !item.separated) last.push(item);
    else sections.push([item]);
  }
  return sections.map((section, index) => ({
    id: `section ${index}`,
    label: "",
    inline: true,
    singleSelection: section.every((item) => item.checked !== undefined),
    items: section.map((item) => ({ id: item.id, label: item.label, icon: item.symbol, svg: svgOf(item.icon), checked: item.checked, destructive: item.destructive })),
  }));
}

const separator: SystemMenuItem = { type: "separator" };
export const systemMenu = <Id extends string>(items: readonly MenuAction<Id>[], onSelect: (id: Id) => void) =>
  items.flatMap((item): SystemMenuItem[] => [
    ...(item.separated ? [separator] : []),
    { label: item.label, icon: item.icon, symbol: item.symbol, checked: item.checked, destructive: item.destructive, onSelect: () => onSelect(item.id) },
  ]);

const choose = <Id extends string>(props: Props<Id>, id: string, anchor?: ViewRef) => {
  const item = props.items.find((each) => each.id === id);
  if (item) props.onSelect(item.id, anchor);
};

/** A drawn menu refocuses the composer on close unless `refocus` says no (false, or a function of the chosen id, undefined when none). */
export function Menu<Id extends string>(props: Props<Id> & { trigger: JSX.Element; accessibilityLabel: string; placement?: "top" | "bottom"; onClose?: () => void; refocus?: boolean | ((chosen: Id | undefined) => boolean) }) {
  let chosen: Id | undefined;
  let anchor: ViewRef | undefined;
  const refocus = () => (typeof props.refocus === "function" ? props.refocus(chosen) : props.refocus !== false);
  return (
    <Anchor.Provider value={(ref) => (anchor = ref)}>
      {menuKind === "touch" ? (
        <MenuButton items={touchItems(props.items)} onSelect={({ id }) => choose(props, id, anchor)} accessibilityLabel={props.accessibilityLabel} class="min-w-0 shrink">
          {props.trigger}
        </MenuButton>
      ) : (
        <BaseMenu
          trigger={props.trigger}
          placement={props.placement}
          offset={6}
          popupClass={popupClass}
          onOpenChange={({ open }) => open && (chosen = undefined)}
          onClose={() => {
            props.onClose?.();
            if (refocus()) focusComposer();
          }}
        >
          <Items items={props.items} onSelect={(id) => ((chosen = id), props.onSelect(id, anchor))} />
        </BaseMenu>
      )}
    </Anchor.Provider>
  );
}

export function ContextMenu<Id extends string>(props: Props<Id> & { children: JSX.Element }) {
  let row: ViewRef | undefined;
  if (menuKind === "desktop")
    return (
      <View ref={(ref) => (row = ref)} onContextMenu={(event) => props.items.length && void SystemMenu.popup(systemMenu(props.items, (id) => props.onSelect(id, row)), event.pagePosition)}>
        {props.children}
      </View>
    );
  const trigger = <View ref={(ref) => (row = ref)}>{props.children}</View>;
  if (menuKind === "touch")
    return <BaseContextMenu disabled={props.items.length === 0} items={touchItems(props.items)} onSelect={({ id }) => choose(props, id, row)} trigger={trigger} />;
  return (
    <BaseContextMenu disabled={props.items.length === 0} trigger={trigger} margin={8} popupClass={popupClass}>
      <Items items={props.items} onSelect={(id) => props.onSelect(id, row)} />
    </BaseContextMenu>
  );
}

/** Inside a `Menu` it is the anchor its choices hear; `ref` exposes it to anything else that points at it. */
export function MenuTrigger(props: { label?: string; icon?: string; iconClass?: string; accessibilityLabel: string; chevron?: boolean; tooltip?: JSX.Element; class?: string; ref?: (ref: ViewRef) => void; children?: JSX.Element }) {
  const anchor = Anchor();
  return (
    <View
      ref={(ref) => (anchor?.(ref), props.ref?.(ref))}
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      tooltip={props.tooltip}
      desktop={{ windowDrag: false }}
      class={`group ${control} min-w-0 shrink flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-2 ${hover("hover:bg-hover")} active:bg-selected ${focusRing} ${props.class ?? ""}`}
    >
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.small} class={props.iconClass ?? `text-muted-foreground ${hover("group-hover:text-foreground")}`} />}</If>
      <If when={props.label}>{(label) => <Text class="line-clamp-1 shrink text-sm font-medium text-foreground">{label()}</Text>}</If>
      {props.children}
      <If when={props.chevron}>
        <Glyph icon={ChevronDown} size={iconSize.tiny} class="text-faint" />
      </If>
    </View>
  );
}
