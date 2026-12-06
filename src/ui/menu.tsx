// Menus, from one list of actions (`MenuAction`), each shown as its platform
// shows menus (`menuKind`):
// - `Menu` drops down from its trigger. On iOS and Android it is the system's
//   (UIMenu, the popup menu: `MenuButton`); elsewhere it is drawn at the
//   trigger, so a choice can say what it does under its label (a permission
//   mode): a bordered popover surface with a soft shadow, rows with an icon,
//   for a choice of one a check on the chosen row.
// - `ContextMenu` opens on a row: the OS's own context menu at the pointer on
//   the desktops (`Menu.popup`), the system's long-press menu on iOS and
//   Android, drawn on the web and in the terminal.
// - `systemMenu` gives the same actions as the menus the system builds from
//   data (iOS's header bar items).
// `MenuTrigger` is the button that opens a menu: an icon, a label, a chevron.
// A choice hears where its menu was opened from (`onSelect(id, anchor)`): the
// trigger (a `MenuTrigger` registers itself with its menu) or the row, so what
// it opens can point at it (a share sheet's popover on macOS and iPad).
// In a terminal the check and the chevron are its characters (`glyph.tsx`),
// and the chosen row is bold beside its check, so it reads apart from the row
// the keyboard is on (which the terminal draws reversed). A drawn menu gives
// the focus back to the composer as it closes, however it closed (a choice,
// Escape, a press outside), as the picker's and the palette's do.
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

/**
 * Whose menus these are: `"desktop"` where the OS pops up its own context menu (macOS, Windows, Linux),
 * `"touch"` where the system shows its own menus from items (iOS, Android), `"drawn"` where nsh draws them
 * (the web, which has no system menu for a view; the terminal).
 */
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
/** A choice, with where its menu was opened from (its trigger, its row) when that is known. */
export type OnSelect<Id extends string> = (id: Id, anchor?: ViewRef) => void;
type Props<Id extends string> = { items: readonly MenuAction<Id>[]; onSelect: OnSelect<Id> };

/** Where a `MenuTrigger` registers itself with the menu it opens. */
const Anchor = context<((ref: ViewRef) => void) | undefined>(undefined);

/** The app's popup surface, shared by its drawn menus. */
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
/** An icon's SVG document, for Android's system menus (which draw SVG, not URIs); iOS's take SF Symbols' names instead. */
export const svgOf = (icon: string | undefined) => (icon?.startsWith(svgUri) ? decodeURIComponent(icon.slice(svgUri.length)) : undefined);

/** The items as the system's menus on iOS and Android take them: each run between separators a section, one choice when each of its items is checked or not. */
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
/** The items as the menus the system builds from data take them: the desktops' context menus, iOS's header bar menus. */
export const systemMenu = <Id extends string>(items: readonly MenuAction<Id>[], onSelect: (id: Id) => void) =>
  items.flatMap((item): SystemMenuItem[] => [
    ...(item.separated ? [separator] : []),
    { label: item.label, icon: item.icon, symbol: item.symbol, checked: item.checked, destructive: item.destructive, onSelect: () => onSelect(item.id) },
  ]);

/** Reports the system menu's choice by the item's own id. */
const choose = <Id extends string>(props: Props<Id>, id: string, anchor?: ViewRef) => {
  const item = props.items.find((each) => each.id === id);
  if (item) props.onSelect(item.id, anchor);
};

/**
 * A menu its trigger opens: the system's on iOS and Android, drawn (with each choice's detail) elsewhere. A drawn one
 * hears `onClose` once it is gone, and then gives the composer the focus back, unless `refocus` says no: false for a
 * menu not in the main window, or a function of the choice (undefined when it closed without one) for a menu whose
 * choice opens a dialog of its own (`(id) => id !== "add"`).
 */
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

/** A row's menu: the OS's context menu at the pointer on the desktops, the system's long-press menu on iOS and Android, drawn on the web and in the terminal. Its choice's anchor is the row. */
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

/**
 * What opens a menu or popover: an icon, an optional label and a chevron, quiet until hovered. `tooltip` names it (and
 * its shortcut) where a pointer rests on it; touch screens read `accessibilityLabel`. Inside a `Menu` it is the anchor
 * its choices hear; `ref` gives it to anything else that points at it.
 */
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
