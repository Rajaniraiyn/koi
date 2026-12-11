// Acting on an item and the actions behind a button. Pick the surface by what the user is doing, never by the device;
// its form (a menu or the bottom sheet) is `ui/surface.ts`'s one decision, from the input that opens it and the window.
//
// - Acting on an item (a session row, a message, a file): `Actions` around it, or `ActionsMenu` on a "more" button,
//   from one list of grouped `Action`s.
//   - A right click opens them at the pointer: the OS's own context menu where it sits with the app
//     (`conventions.contextMenu`: macOS, Windows), else the drawn menu in the popover material. So does the keyboard
//     (Shift+F10, the Menu key) and the button with a pointer or a key.
//   - A hand on the glass (a finger or a pen, `direct()`) in a compact width: a long press (or the button) opens the
//     app's bottom sheet, Discord's way: optional quick actions on top, then the groups as cards, dragged down to
//     dismiss, with a haptic where the OS has them. Never Android's popup menu, whose colours are the system's.
//   - A hand on the glass in a wider window gets the drawn menu at the finger, as iPadOS and Android tablets do, with a
//     finger's rows and padding (the target tokens follow the finger).
// - Choosing a value (a model, a permission mode, a workspace): `Picker` or `PickerPanel` (`picker.tsx`).
// - Confirming something consequential: a dialog (`confirm` in `dialog.tsx`).
// - Going somewhere: a page pushed on the `NavStack` when the layout is stacked, a pane beside the content when there
//   is room. Never a sheet or a menu.
//
// nsh's own menus would pick a form of their own (`presentation: "auto"` is a bottom sheet on any phone, whatever the
// input and the width), so the drawn menus here are always told `"popover"`: the sheet is Koi's own (`ActionSheet`).
import { context, effect, keymap, Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button, ContextMenu as BaseContextMenu, Menu as BaseMenu, type MenuButtonItem, MenuItem, MenuSeparator } from "nsh/base";
import { Menu as SystemMenu, type MenuItem as SystemMenuItem } from "nsh/desktop";
import { Icon } from "./glyph";
import type { JSX } from "nsh/jsx-runtime";
import { keyed } from "../lib/input";
import { cells, conventions } from "../lib/traits";
import { feedback } from "./feedback";
import { symbolOf } from "./icon-sets/draw";
import { material } from "./material";
import { controlHeight, iconSize, inset, overlay, row } from "./scale";
import { BottomSheet } from "./sheet";
import { hover, press } from "./states";
import type { PopupSide } from "./motion";
import { openingMotion, overlayForm } from "./surface";
import { type } from "./type";

export type Action<Id extends string = string> = {
  id: Id;
  label: string;
  /** Its icon (`ui/icon.ts`): the drawn menus', the sheets', the desktops' and Android's, and its SF Symbol iOS's
   * system menus show. */
  icon?: string;
  /** What it does, under its label (drawn menus and sheets). */
  detail?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Its keystroke (`"mod+shift+d"`), shown at the end of a pointer's menu row. */
  shortcut?: string;
  /** One choice of a group: whether it is the chosen one. */
  checked?: boolean;
  /** What screen readers (and tests) call it, when not its label. */
  accessibilityLabel?: string;
};

/** Actions that belong together, apart from the others: a menu's run between separators, a sheet's card. */
export type ActionGroup<Id extends string = string> = { label?: string; actions: readonly Action<Id>[] };

/** `anchor` is the item or button the actions came from, for what points back at it (a share popover). */
type OnAction<Id extends string> = (id: Id, anchor?: ViewRef) => void;

type ActionsProps<Id extends string> = {
  groups: readonly ActionGroup<Id>[];
  /** The sheet's row of quick actions above the groups (a finger's only); a pointer's menu lists them first. */
  quick?: readonly Action<Id>[];
  /** The sheet's heading: what the actions are about. */
  title?: string;
  onSelect: OnAction<Id>;
};

/**
 * Around a menu's or a picker's trigger: a pointer's press there leaves the keyboard focus where it is, so the composer
 * keeps editing under the surface it opens, as GTK's menu buttons and macOS's leave a field focused. nsh's desktops
 * otherwise end a field's editing on a press outside it (GTK's `blur_in` as the button goes down); with that blur in
 * the middle of the press, GTK's menus did not open from a focused composer. Tab still stops at the trigger
 * (`focusable` is the view's own: a wrapper is no stop), the open menu takes the arrows from the field, and closing
 * hands the focus back as before.
 */
// `class` places it in its row as its trigger would be: by default it gives way, so a chip that truncates still can; an
// icon button's never does (`shrink-0`).
export const KeepsFocus = (props: { class?: string; children: JSX.Element }) => (
  <View focusable={false} class={props.class ?? "min-w-0 shrink"}>{props.children}</View>
);

/** A menu trigger inside `ActionsMenu` (`MenuTrigger`) reports its view here, so a choice hears where it came from. */
export const ActionAnchor = context<((ref: ViewRef) => void) | undefined>(undefined);

/** OS: the OS's own context menu on a right click (macOS, Windows in a window of their own; `conventions.contextMenu`). */
const systemContextMenu = conventions.contextMenu === "system";

/** The drawn menu's popup, of the popover material, its rows `--popover-inset` in (a finger's wider). Read in a
 * binding: the material's blur reads the theme's tokens, which a module's top level runs before (a `blur(NaNpx)`
 * there). */
const menuPopupClass = () => `min-w-48 max-w-80 rounded-(--radius) ${inset.popover} ${material("popover").class}`;
const menuPopupStyle = () => material("popover").style;

/**
 * How a drawn menu came out: the side it went on (`onPosition`), so it grows out of where it was opened (its trigger,
 * or the pointer for a context menu) and goes back there, and whether a key opened it, so it appears and goes at once
 * (`openingMotion`). Read `motion()` in bindings.
 */
function menuOpening(initial: PopupSide = "bottom") {
  const side = signal<PopupSide>(initial);
  const byKey = signal(false);
  return {
    /** Call as it opens. */
    opened: () => byKey.set(keyed()),
    placed: ({ placement }: { placement: PopupSide }) => side.set(placement),
    motion: () => openingMotion(byKey(), side()),
  };
}

/** A pointer's menu lists the quick actions as its first group. */
const pointerGroups = <Id extends string>(props: Pick<ActionsProps<Id>, "groups" | "quick">): readonly ActionGroup<Id>[] =>
  props.quick?.length ? [{ actions: props.quick }, ...props.groups] : props.groups;

const hasActions = <Id extends string>(props: Pick<ActionsProps<Id>, "groups" | "quick">) => Boolean(props.quick?.length) || props.groups.some((group) => group.actions.length);

const findAction = <Id extends string>(props: Pick<ActionsProps<Id>, "groups" | "quick">, id: string) =>
  pointerGroups(props).flatMap((group) => group.actions).find((action) => action.id === id);

/** The OS's own menu (`Menu.popup`, a menu bar's), from the groups. */
export const systemItems = <Id extends string>(groups: readonly ActionGroup<Id>[], onSelect: (id: Id) => void): SystemMenuItem[] =>
  groups
    .filter((group) => group.actions.length)
    .flatMap((group, index): SystemMenuItem[] => [
      ...(index ? [{ type: "separator" } as const] : []),
      ...group.actions.map((action): SystemMenuItem => ({
        label: action.label,
        icon: action.icon,
        symbol: symbolOf(action.icon),
        shortcut: action.shortcut,
        checked: action.checked,
        disabled: action.disabled,
        destructive: action.destructive,
        onSelect: () => onSelect(action.id),
      })),
    ]);

const svgUri = "data:image/svg+xml,";
/** Android's system menus draw SVG, not URIs; iOS takes SF Symbols' names instead. */
const svgOf = (icon: string | undefined) => (icon?.startsWith(svgUri) ? decodeURIComponent(icon.slice(svgUri.length)) : undefined);

/** iOS's system menu (`MenuButton`) from the groups: each a section, a single choice when all its items are checkable. */
export const buttonItems = <Id extends string>(groups: readonly ActionGroup<Id>[]): MenuButtonItem[] =>
  groups.map((group, index) => ({
    id: `section ${index}`,
    label: group.label ?? "",
    inline: true,
    singleSelection: group.actions.length > 0 && group.actions.every((action) => action.checked !== undefined),
    items: group.actions.map((action) => ({ id: action.id, label: action.label, icon: symbolOf(action.icon), svg: svgOf(action.icon), checked: action.checked, disabled: action.disabled, destructive: action.destructive })),
  }));

/** The drawn menu's rows (in a `Menu` or `ContextMenu` of nsh), kept by id so a new list updates them in place. */
function MenuRows<Id extends string>(props: { groups: readonly ActionGroup<Id>[]; onSelect: (id: Id) => void }) {
  return (
    <Each of={props.groups.filter((group) => group.actions.length)} key={(group, index) => group.label ?? index}>
      {(group, index) => (
        <>
          <If when={index()}>
            <MenuSeparator class="mx-1 my-1 h-px bg-border" />
          </If>
          <If when={group().label}>{(label) => <Text class={`px-2 pt-1.5 pb-1 ${type.meta} font-medium text-muted-foreground`}>{label()}</Text>}</If>
          <Each of={group().actions} key={(action) => action.id}>
            {(action) => (
              <MenuItem
                onSelect={() => props.onSelect(action().id)}
                disabled={action().disabled}
                destructive={action().destructive}
                checked={action().checked}
                role={action().checked === undefined ? undefined : "menuitemradio"}
                accessibilityLabel={action().accessibilityLabel ?? action().label}
                class={`group ${controlHeight} flex-row items-center gap-2.5 rounded-(--radius-control) px-2 py-1 checked:bg-selected ${hover("hover:bg-accent data-destructive:hover:bg-down-tint")} focus:bg-accent data-destructive:focus:bg-down-tint ${press.fill()} disabled:opacity-40`}
              >
                <If when={action().icon}>
                  {(icon) => <Icon icon={icon()} size={iconSize.control} class="text-muted-foreground group-data-destructive:text-destructive" />}
                </If>
                <View class="min-w-0 flex-1">
                  <Text class={`${type.label} text-popover-foreground group-data-destructive:text-destructive ${cells ? "group-checked:font-bold" : "group-checked:font-medium"}`}>{action().label}</Text>
                  <If when={action().detail}>{(detail) => <Text class={`${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
                </View>
                <If when={action().shortcut}>{(shortcut) => <Text class={`${type.meta} text-faint`}>{keymap.label(shortcut())}</Text>}</If>
              </MenuItem>
            )}
          </Each>
        </>
      )}
    </Each>
  );
}

function SheetRow<Id extends string>(props: { action: Action<Id>; onSelect: (id: Id) => void }) {
  const tone = () => (props.action.destructive ? "text-destructive" : "text-foreground");
  return (
    <Button
      onPress={() => props.onSelect(props.action.id)}
      disabled={props.action.disabled}
      role={props.action.checked === undefined ? undefined : "menuitemradio"}
      accessibilityState={props.action.checked === undefined ? undefined : { checked: props.action.checked }}
      accessibilityLabel={props.action.accessibilityLabel ?? props.action.label}
      class={`group ${row} flex-row items-center gap-3 px-4 py-2 checked:bg-selected ${press.fill()} disabled:opacity-40`}
    >
      <If when={props.action.icon}>{(icon) => <Icon icon={icon()} size={iconSize.control} class={props.action.destructive ? "text-destructive" : "text-muted-foreground"} />}</If>
      <View class="min-w-0 flex-1">
        <Text class={`${type.body} ${tone()} group-checked:font-medium`}>{props.action.label}</Text>
        <If when={props.action.detail}>{(detail) => <Text class={`${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
      </View>
    </Button>
  );
}

/**
 * A finger's actions: a bottom sheet with an optional heading, a row of quick actions, then each group as a card of
 * rows. Choosing one closes it, then runs it. It is dragged down, tapped outside or backed out of to dismiss.
 */
function ActionSheet<Id extends string>(props: Omit<ActionsProps<Id>, "onSelect"> & { open: boolean; onOpenChange: (open: boolean) => void; onSelect: (id: Id) => void; onClose?: () => void }) {
  const choose = (id: Id) => {
    props.onOpenChange(false);
    props.onSelect(id);
  };
  return (
    <BottomSheet open={props.open} onOpenChange={props.onOpenChange} onClose={props.onClose} accessibilityLabel={props.title ?? "Actions"}>
      <Scroll class="shrink" contentClass={`gap-3 ${inset.sheet} pt-1 pb-4`}>
        <If when={props.title}>{(title) => <Text role="header" class={`line-clamp-1 px-1 ${type.meta} font-medium text-muted-foreground`}>{title()}</Text>}</If>
        <If when={props.quick?.length}>
          <View class="flex-row gap-2">
            <Each of={props.quick ?? []} key={(action) => action.id}>
              {(action) => (
                <Button
                  onPress={() => choose(action().id)}
                  disabled={action().disabled}
                  accessibilityLabel={action().accessibilityLabel ?? action().label}
                  class={`flex-1 items-center gap-1.5 rounded-(--radius-pane) bg-raised px-2 py-3 ${press.fill()} ${press.give} disabled:opacity-40`}
                >
                  <If when={action().icon}>{(icon) => <Icon icon={icon()} size={iconSize.control} class={action().destructive ? "text-destructive" : "text-foreground"} />}</If>
                  <Text class={`line-clamp-1 ${type.meta} ${action().destructive ? "text-destructive" : "text-foreground"}`}>{action().label}</Text>
                </Button>
              )}
            </Each>
          </View>
        </If>
        <Each of={props.groups.filter((group) => group.actions.length)} key={(group, index) => group.label ?? index}>
          {(group) => (
            <View class="gap-1">
              <If when={group().label}>{(label) => <Text class={`px-1 ${type.meta} font-medium text-muted-foreground`}>{label()}</Text>}</If>
              <View class="overflow-hidden rounded-(--radius-pane) bg-raised">
                <Each of={group().actions} key={(action) => action.id}>
                  {(action, index) => (
                    <>
                      <If when={index()}>
                        <View class="ml-12 h-px bg-border" />
                      </If>
                      <SheetRow action={action()} onSelect={choose} />
                    </>
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </Scroll>
    </BottomSheet>
  );
}

/**
 * The actions on an item: a right click opens them anchored at the pointer; a long press (with a haptic) opens the sheet
 * where `overlayForm` says (a hand on the glass in a compact width), else the drawn menu at the finger, as iPadOS and
 * Android tablets do. Keyboard users reach them with Shift+F10 or the Menu key where the OS has it (the drawn menu).
 */
export function Actions<Id extends string>(props: ActionsProps<Id> & { disabled?: boolean; class?: string; children: JSX.Element }) {
  const menu = signal(false);
  const sheet = signal(false);
  const opening = menuOpening();
  let item: ViewRef | undefined;
  const off = () => props.disabled || !hasActions(props);
  const choose = (id: Id) => {
    if (findAction(props, id)) props.onSelect(id, item);
  };
  const trigger = (
    <View
      ref={(ref) => (item = ref)}
      class={props.class}
      onContextMenu={systemContextMenu ? (event) => {
        // The groups may come later (one `Actions` around a list shows its hovered line's): decided at the click.
        if (off() || event.pointerType === "touch") return;
        menu.set(false);
        sheet.set(false);
        void SystemMenu.popup(systemItems(pointerGroups(props), choose), event.pagePosition);
      } : undefined}
    >
      {props.children}
    </View>
  );
  return (
    <>
      <BaseContextMenu
        open={menu()}
        // Never by the groups: a surface whose groups come with the item under the pointer (one `Actions` round a list)
        // has none until a touch lands, and a disabled menu would not take the hold that touch starts. It decides when
        // it is asked.
        disabled={props.disabled}
        onOpenChange={({ open, reason }) => {
          if (open && off()) return;
          // The system popup already owns secondary clicks and keyboard requests on these desktops.
          if (open && systemContextMenu && reason === "contextMenu") return;
          // A held finger or pen: never the system's popup. The sheet where the surface rule says, else the drawn menu at
          // the finger. A right click or a key is anchored, whatever the room.
          if (open && reason === "longPress") {
            feedback.longPressed();
            if (overlayForm("actions") !== "popup") return sheet.set(true);
          }
          if (open) opening.opened();
          menu.set(open);
        }}
        presentation="popover"
        margin={overlay.margin}
        onPosition={opening.placed}
        popupClass={`${menuPopupClass()} ${opening.motion().class}`}
        popupStartingClass={opening.motion().starting}
        popupEndingClass={opening.motion().ending}
        popupStyle={menuPopupStyle()}
        trigger={trigger}
      >
        <MenuRows groups={pointerGroups(props)} onSelect={choose} />
      </BaseContextMenu>
      <ActionSheet open={sheet()} onOpenChange={sheet.set} title={props.title} quick={props.quick} groups={props.groups} onSelect={choose} />
    </>
  );
}

/**
 * The actions behind a button (a "more" button, a menu of commands): the sheet or the anchored drawn menu, as
 * `overlayForm` decides from the press or key that opens it. `onClose` hears which action closed it, none when
 * dismissed.
 */
export function ActionsMenu<Id extends string>(
  props: ActionsProps<Id> & {
    trigger: JSX.Element;
    accessibilityLabel: string;
    placement?: "top" | "bottom";
    onOpen?: () => void;
    onClose?: (chosen?: Id) => void;
  },
) {
  const menu = signal(false);
  const sheet = signal(false);
  const opening = menuOpening(props.placement);
  let chosen: Id | undefined;
  let anchor: ViewRef | undefined;
  const choose = (id: Id) => {
    if (!findAction(props, id)) return;
    chosen = id;
    props.onSelect(id, anchor);
  };
  // Each opening starts with nothing chosen.
  effect(() => {
    if (menu() || sheet()) chosen = undefined;
  });
  return (
    <ActionAnchor.Provider value={(ref) => (anchor = ref)}>
      <KeepsFocus>
        <BaseMenu
          open={menu()}
          onOpenChange={({ open }) => {
            if (open) props.onOpen?.();
            if (open && overlayForm("actions") !== "popup") return sheet.set(true);
            if (open) opening.opened();
            menu.set(open);
          }}
          onClose={() => props.onClose?.(chosen)}
          trigger={props.trigger}
          presentation="popover"
          placement={props.placement}
          offset={overlay.clear}
          onPosition={opening.placed}
          popupClass={`${menuPopupClass()} ${opening.motion().class}`}
          popupStartingClass={opening.motion().starting}
          popupEndingClass={opening.motion().ending}
          popupStyle={menuPopupStyle()}
        >
          <MenuRows groups={pointerGroups(props)} onSelect={choose} />
        </BaseMenu>
      </KeepsFocus>
      <ActionSheet
        open={sheet()}
        onOpenChange={sheet.set}
        onClose={() => props.onClose?.(chosen)}
        title={props.title ?? props.accessibilityLabel}
        quick={props.quick}
        groups={props.groups}
        onSelect={choose}
      />
    </ActionAnchor.Provider>
  );
}
