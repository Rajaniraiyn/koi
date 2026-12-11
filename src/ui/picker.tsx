// Choosing a value (a model, a permission mode, a workspace). The general rule for surfaces is in `actions.tsx`; this
// is its part for choices. Every choice, short (a permission mode: `Picker`) or long (the model:
// `PickerPanel`), takes one surface, whose form `ui/surface.ts` decides from the input and the window as it opens:
// - For a hand on the glass in a compact width it is the app's bottom sheet: a grabber, a title (the OS's: centered
//   on iOS, smaller at the start on Android and the desktops), then the rows. It closes with a drag down, a tap on the
//   scrim or Back, so it has no close button. In a short, wide window a long choice takes the sheet at the whole
//   height, where a popover beside the finger would show a few rows.
// - Otherwise (a pointer or a keyboard, or a finger with room) it is a popover anchored at its trigger, of the same
//   title and rows; Escape or a click outside closes it. Opened by a key, it appears at once.
// Either way it is one surface: rows sit on it directly, inset with rounded corners (a popover's `--popover-inset`, a
// sheet's `--sheet-inset`), never on cards inside it. A long
// choice is sectioned by quiet headers (`ChoiceSection`, T3 Code's and opencode's way) and folds its tail behind one
// quiet row (`QuietRow`: "Older models"). The popover is as tall as its content up to its own cap (`popoverHeight`, points)
// and as tall as its room: nsh places it there (on the desktops the screen the window is on, so it reaches past the
// window's edges in a popup of its own as the system's menus do; elsewhere the window's safe area) and reports that
// room (`onPosition`'s `available`, `fitPopupToRoom`), which caps it, as nsh never shortens a popup itself. It goes above or below its trigger by
// where the room is, its rows scrolling. A choice whose pointer form is its own (the model's T3 Code-style browser: an agent rail beside a dense,
// searchable list) gives `ChoiceSurface` its popover and its sheet apart. On iOS a short list is the system's menu
// (`conventions.picker`).
// Each trigger is a button of its own (`MenuTrigger` with `onPress`) that opens on the press's release, and the
// popover's own trigger handling is ignored, so one press is one opening.
//
// The chosen row. Every Koi selector (these pickers, the drawn menus and action sheets of `actions.tsx`) marks it
// one way: a quiet tonal fill (`bg-selected`) behind the whole row and its label in medium weight, with no tick.
// - Evidence: the references disagree on the tick (Claude's model sheet puts one at the end, Gemini's menu at the
//   start, ChatGPT's model slider fills the chosen stop instead), so the tick is a habit, not a convention to keep.
//   Material 3's expressive menus and its navigation, chips and segmented buttons mark a selection with a filled
//   container; Apple's lists use a trailing checkmark, its menus a leading one, and its sidebars and segmented
//   controls a fill. Koi's own segmented controls, add-machine options and session rows already use the fill.
// - Why the fill: the trigger already names the current value, so the list only has to orient; a fill reads at a
//   glance from the far edge of a row, the weight change carries it without color (WCAG 1.4.1), and a tick competes
//   with the rows' real trailing content (a favorite's star, a shortcut).
// - Screen readers still hear it: the rows are `menuitemradio` with `checked`. The OS's own menus (iOS's, macOS's and
//   Windows' context menus) keep their system checkmark, which is theirs to draw.
import { context, effect, keymap, Scroll, signal, Text, token, View, type ViewRef } from "nsh";
import { Button, MenuButton, Popover, type SheetDetent } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "./glyph";
import { conventions } from "../lib/traits";
import { feedback } from "./feedback";
import { fitPopupToRoom } from "../upstream/popup-room";
import { buttonItems, KeepsFocus } from "./actions";
import { Surface } from "./material";
import { concentric, iconSize, inset, overlay, row, rowLarge } from "./scale";
import { BottomSheet } from "./sheet";
import { hover, press, rowFocusRing } from "./states";
import type { PopupSide } from "./motion";
import { opening, openingMotion } from "./surface";
import { type } from "./type";

export type Choice<Id extends string = string> = {
  id: Id;
  label: string;
  /** One line on what choosing it means. */
  detail?: string;
  /** Its icon (`ui/icon.ts`), which carries its SF Symbol for iOS's system menu. */
  icon?: string;
  /** It gives up a safeguard (a mode that never asks): its icon and `badge` take the destructive color, quietly. */
  destructive?: boolean;
  /** A short tag after its name ("Risky"). */
  badge?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
};

/** The rows' corners, nested in the popover's at its inset (`--popover-inset`). */
const rowRadius = () => concentric(token("radius"), token("popover-inset"));

/** Whether a choice's body is on the bottom sheet rather than the popover: its rows take the sheet's inset. */
const OnSheet = context(false);

/** Up to this many rows a choice is short: it fits a popover beside the finger in a short room. */
export const shortChoice = 6;

/**
 * A choice's row, inset on the surface with rounded corners: its icon, its name over one line of detail, its badge,
 * then `trailing` (a favorite's star). Chosen, it is filled and its name is medium (the rule above). `onLongPress` is
 * a finger's second action on it.
 */
export function ChoiceRow<Id extends string>(props: {
  choice: Choice<Id>;
  checked: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  trailing?: JSX.Element;
  ref?: (ref: ViewRef) => void;
}) {
  return (
    <View
      ref={props.ref}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      disabled={props.choice.disabled}
      role="menuitemradio"
      accessibilityState={{ checked: props.checked, disabled: props.choice.disabled }}
      accessibilityLabel={props.choice.accessibilityLabel ?? props.choice.label}
      // The chosen row keeps its fill under the pointer and the keyboard's focus: `aria-checked:` outranks `hover:`,
      // `focus:` and `active:`.
      class={`group ${props.choice.detail ? rowLarge : row} flex-row items-center gap-3 px-3 py-2 ${hover("hover:bg-hover")} focus:bg-hover ${press.fill()} aria-checked:bg-selected disabled:opacity-40 ${rowFocusRing}`}
      style={{ borderRadius: rowRadius() }}
    >
      <If when={props.choice.icon}>
        {(icon) => <Icon icon={icon()} size={iconSize.control} class={props.choice.destructive ? "text-destructive" : "text-muted-foreground group-aria-checked:text-foreground"} />}
      </If>
      <View class="min-w-0 flex-1">
        <View class="flex-row items-baseline gap-2">
          <Text class={`line-clamp-1 shrink ${type.body} text-foreground group-aria-checked:font-medium`}>{props.choice.label}</Text>
          <If when={props.choice.badge}>{(badge) => <Text class={`${type.meta} ${props.choice.destructive ? "text-destructive" : "text-muted-foreground"}`}>{badge()}</Text>}</If>
        </View>
        <If when={props.choice.detail}>{(detail) => <Text class={`line-clamp-2 ${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
      </View>
      {props.trailing}
    </View>
  );
}

/** A quiet row in line with the rows' names (muted, no icon) that reveals more of its section: "Older models". */
export function QuietRow(props: { label: string; onPress: () => void; accessibilityLabel?: string }) {
  return (
    <Button
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class={`${row} flex-row items-center px-3 ${hover("hover:bg-hover")} focus:bg-hover ${press.fill()} ${rowFocusRing}`}
      style={{ borderRadius: rowRadius() }}
    >
      <Text class={`line-clamp-1 ${type.body} text-muted-foreground`}>{props.label}</Text>
    </Button>
  );
}

/** A section of a long choice: a quiet header (an icon, a name, a note at its end) in line with the rows, then them. */
export function ChoiceSection(props: { label?: string; icon?: string; note?: string; children: JSX.Element }) {
  return (
    <View class="gap-0.5">
      <If when={props.label}>
        {(label) => (
          <View role="header" accessibilityLabel={label()} class="flex-row items-center gap-2 px-3 pt-3 pb-1">
            <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.inline} class="text-muted-foreground" />}</If>
            <Text class={`line-clamp-1 flex-1 ${type.meta} font-medium text-muted-foreground`}>{label()}</Text>
            <If when={props.note}>{(note) => <Text class={`line-clamp-1 shrink ${type.meta} text-faint`}>{note()}</Text>}</If>
          </View>
        )}
      </If>
      {props.children}
    </View>
  );
}

/** Up and Down move the keyboard's focus along `rows` while `active`; it starts on the chosen row. */
export function pickerArrowKeys(active: () => boolean, rows: () => (ViewRef | undefined)[], start: () => number) {
  let at = 0;
  // The start follows the rows (a search narrows them) without binding the keys again.
  effect(() => {
    if (active()) at = Math.max(0, start());
  });
  effect(() => {
    if (!active()) return;
    const move = (by: number) => {
      const list = rows();
      if (!list.length) return;
      at = (at + by + list.length) % list.length;
      list[at]?.focus();
    };
    const offs = [keymap.bind("down", () => move(1), { when: "always", overFocused: true }), keymap.bind("up", () => move(-1), { when: "always", overFocused: true })];
    return () => offs.forEach((off) => off());
  });
}

/**
 * A choice's surface (the rule above), decided as it opens (`ui/surface.ts`): `sheet()` in the app's bottom sheet, or
 * `popover()` anchored at the trigger, which flips above or below by the room there is.
 */
export function ChoiceSurface(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The trigger, given the press that opens it (`MenuTrigger` with `onPress`). */
  trigger: (open: () => void) => JSX.Element;
  accessibilityLabel: string;
  placement?: "top" | "bottom";
  /** The popover's classes: its width and layout (`max-w-full` keeps it in the window). */
  popoverClass?: string;
  /** Its maximum height in points (`popoverHeight`). */
  popoverHeight?: number;
  /** More rows than a short room's popover shows (the default): there it takes the sheet at the whole height. */
  long?: boolean;
  /** A sheet of one height, whatever it holds, its rows scrolling inside it: a choice whose content changes under the
   * finger (the model's harness tabs, its effort row) never resizes the sheet, so its slide is never relaid out. */
  sheetHeight?: SheetDetent;
  onOpen?: () => void;
  onClose?: () => void;
  popover: () => JSX.Element;
  sheet: () => JSX.Element;
}) {
  // Decided as it opens and kept while it is open; an opening by the app (a shortcut) is the keyboard's.
  const opened = opening(() => props.open, "choice", () => props.long ?? true);
  // The side it went on (the other one when the room asks), so it grows out of the trigger and goes back into it.
  const side = signal<PopupSide>(props.placement ?? "bottom");
  // The room on that side: nsh places the popup but never shortens it, so a short window caps it here (its rows scroll).
  const fit = fitPopupToRoom(() => props.popoverHeight);
  // A press opens it out of its trigger; a key (Mod+Shift+M, Enter on the trigger) shows it at once, as what the
  // keyboard does never animates (Emil Kowalski). It keeps the opening's way while it closes.
  const motion = () => openingMotion(opened().byKey, side());
  return (
    <>
      <KeepsFocus>
        <Popover
          open={opened().form === "popup"}
          onOpenChange={(event) => event.reason !== "triggerPress" && props.onOpenChange(event.open)}
          onOpen={() => props.onOpen?.()}
          onClose={() => props.onClose?.()}
          placement={props.placement ?? "bottom"}
          align="start"
          offset={overlay.clear}
          margin={overlay.margin}
          onPosition={({ placement, available }) => {
            side.set(placement);
            fit.place(available);
          }}
          popupClass={`${props.popoverClass ?? "w-96"} max-w-full ${motion().class}`}
          popupStartingClass={motion().starting}
          popupEndingClass={motion().ending}
          popupStyle={fit.style()}
          trigger={props.trigger(() => props.onOpenChange(!props.open))}
        >
          <Surface kind="popover" accessibilityLabel={props.accessibilityLabel} class="max-h-full shrink overflow-hidden rounded-(--radius)">
            {props.popover()}
          </Surface>
        </Popover>
      </KeepsFocus>
      <ChoiceSheet
        open={opened().form === "sheet" || opened().form === "full-sheet"}
        full={opened().form === "full-sheet"}
        height={props.sheetHeight}
        onOpenChange={props.onOpenChange}
        onClose={props.onClose}
        accessibilityLabel={props.accessibilityLabel}
      >
        {props.sheet()}
      </ChoiceSheet>
    </>
  );
}

/** The bottom sheet a choice takes (`ChoiceSurface`'s, a select's), its body on the sheet's inset (`PickerBody`); `full`
 * at the window's whole height. */
export function ChoiceSheet(props: { open: boolean; full?: boolean; height?: SheetDetent; onOpenChange: (open: boolean) => void; onClose?: () => void; accessibilityLabel: string; children: JSX.Element }) {
  return (
    <BottomSheet open={props.open} detents={props.full ? ["large"] : props.height ? [props.height] : undefined} onOpenChange={props.onOpenChange} onClose={props.onClose} accessibilityLabel={props.accessibilityLabel}>
      <OnSheet.Provider value={true}>{props.children}</OnSheet.Provider>
    </BottomSheet>
  );
}

/** A choice's titled rows: the title (the OS's), then the rows, which scroll past the room there is. On the sheet they
 * sit the sheet's inset from its sides, on the popover the popover's; the title's text lines up with the rows'. */
export function PickerBody(props: { title: string; children: JSX.Element; /** Fills the surface it is on (a sheet of one height). */ fill?: boolean }) {
  const edge = OnSheet() ? inset.sheet : inset.popoverX;
  return (
    <View class={`${props.fill ? "min-h-0 flex-1" : "shrink"} pb-2`}>
      {/* The OS's title: iOS's centered on a bar, Material's and the desktops' smaller at the rows' start, on a short bar. */}
      <If
        when={conventions.titleAlign === "center"}
        else={
          <View testID="bar" class={`min-h-(--bar-short) flex-row items-center ${edge}`}>
            <Text role="header" class={`line-clamp-1 flex-1 px-3 ${type.body} font-semibold text-foreground`}>{props.title}</Text>
          </View>
        }
      >
        <View testID="bar" class="min-h-(--bar) flex-row items-center gap-(--bar-gap) px-(--bar-inset)">
          <Text role="header" class={`line-clamp-1 flex-1 text-center ${type.title} font-semibold text-foreground`}>{props.title}</Text>
        </View>
      </If>
      <Scroll class={props.fill ? "min-h-0 flex-1" : "shrink"} contentClass={`gap-0.5 ${edge}`}>
        {props.children}
      </Scroll>
    </View>
  );
}

/** `PickerBody` on `ChoiceSurface`, the same in either form. */
export function PickerPanel(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: (open: () => void) => JSX.Element;
  accessibilityLabel: string;
  title: string;
  placement?: "top" | "bottom";
  /** The popover's width class. */
  width?: string;
  /** See `ChoiceSurface`'s. */
  long?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  children: () => JSX.Element;
}) {
  const body = () => <PickerBody title={props.title}>{props.children()}</PickerBody>;
  return (
    <ChoiceSurface
      open={props.open}
      onOpenChange={props.onOpenChange}
      trigger={props.trigger}
      accessibilityLabel={props.accessibilityLabel}
      placement={props.placement}
      popoverClass={props.width}
      popoverHeight={560}
      long={props.long}
      onOpen={props.onOpen}
      onClose={props.onClose}
      popover={body}
      sheet={body}
    />
  );
}

/** A short flat choice: `PickerPanel` of its choices' rows (iOS: the system's menu). See the rule above. */
export function Picker<Id extends string>(props: {
  /** The chosen choice's id. */
  value?: string;
  choices: readonly Choice<Id>[];
  onChange: (id: Id) => void;
  /** The trigger, given the press that opens the picker (`MenuTrigger` with `onPress`). */
  trigger: (open: () => void) => JSX.Element;
  accessibilityLabel: string;
  /** The title over the rows (and iOS's system menu's). */
  title?: string;
  placement?: "top" | "bottom";
  onClose?: () => void;
}) {
  const open = signal(false);
  const rows: (ViewRef | undefined)[] = [];
  const chosenAt = () => props.choices.findIndex((choice) => choice.id === props.value);
  const choose = (choice: Choice<Id>) => {
    open.set(false);
    if (choice.disabled || choice.id === props.value) return;
    // A press chose it (the arrows only move the focus): a selection tick under the finger.
    feedback.selectionChanged();
    props.onChange(choice.id);
  };
  pickerArrowKeys(open, () => rows, chosenAt);
  if (conventions.picker === "system")
    return (
      <MenuButton
        items={buttonItems([{ actions: props.choices.map((choice) => ({ ...choice, checked: choice.id === props.value })) }])}
        title={props.title}
        onSelect={({ id }) => {
          const found = props.choices.find((choice) => choice.id === id);
          if (found) choose(found);
        }}
        accessibilityLabel={props.accessibilityLabel}
        class="min-w-0 shrink"
      >
        {props.trigger(() => {})}
      </MenuButton>
    );
  return (
    <PickerPanel
      open={open()}
      onOpenChange={open.set}
      onOpen={() => rows[Math.max(0, chosenAt())]?.focus()}
      onClose={() => props.onClose?.()}
      accessibilityLabel={props.title ?? props.accessibilityLabel}
      title={props.title ?? props.accessibilityLabel}
      placement={props.placement}
      width="w-80"
      long={props.choices.length > shortChoice}
      trigger={props.trigger}
    >
      {() => (
        <Each of={props.choices} key={(choice) => choice.id}>
          {(choice, index) => <ChoiceRow ref={(ref) => (rows[index()] = ref)} choice={choice()} checked={choice().id === props.value} onPress={() => choose(choice())} />}
        </Each>
      )}
    </PickerPanel>
  );
}
