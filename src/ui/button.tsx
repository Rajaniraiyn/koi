import { keymap, Text, View, type ViewRef } from "nsh";
import { Button as Base, Tooltip } from "nsh/base";
import { KeepsFocus } from "./actions";
import { feedback } from "./feedback";
import { glyph, Icon } from "./glyph";
import { Surface } from "./material";
import { paced } from "./motion";
import { buttonHeight, control, corners, iconSize, slopFor, smallHeight, tiny } from "./scale";
import { Shortcut } from "./shortcut";
import { focusRing, hover, press } from "./states";
import { type } from "./type";
import { conventions } from "../lib/traits";

/**
 * A control's hint. nsh times it (`Tooltip`): it waits 500 ms for a resting pointer, then the next trigger within 300 ms
 * shows its own at once, so a toolbar reads as the pointer passes (Emil Kowalski's "skip the delay between
 * neighbours"). It comes at once, without a fade, so passing along a toolbar never flickers (nsh's guides: "a continuous
 * preview stays put"), and goes with a short fade (`endingClass`), as macOS's do; reduced motion takes it away at once.
 */
export const Tip = (props: { label: string; shortcut?: string; detail?: string }) => (
  <Tooltip class={`max-w-72 transition-opacity ${paced.quick} ease-out motion-reduce:transition-none`} endingClass="opacity-0">
    <Surface kind="tip" class="gap-0.5 rounded-(--radius-control) px-2 py-1">
      <View class="flex-row gap-2">
        <Text class="shrink text-xs text-popover-foreground">{props.label}</Text>
        <If when={props.shortcut}>{(shortcut) => <Shortcut label={keymap.label(shortcut())} />}</If>
      </View>
      <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
    </Surface>
  </Tooltip>
);

type Look = "primary" | "secondary" | "ghost" | "danger" | "plain";

/** Each look's frame and ink, and its press (`states.press`). A function, read in the binding: the hover wash and the
 * settle follow the input in use (Input axis), so a touch laptop's tap does not leave one, and a mouse on a phone gets
 * it. A filled look dims under the press; a framed or bare one takes the selection's fill. */
const looks = (look: Look): readonly [frame: string, ink: string] => {
  switch (look) {
    case "primary":
      return [`bg-primary ${hover("hover:opacity-90")} ${press.dim()}`, "text-primary-foreground"];
    case "secondary":
      return [`border-(length:--hairline) border-border bg-field ${hover("hover:bg-hover")} ${press.tap()}`, "text-foreground"];
    case "ghost":
      return [`${hover("hover:bg-hover")} ${press.tap()}`, "text-foreground"];
    case "danger":
      return [`border-(length:--hairline) border-destructive ${hover("hover:bg-down-tint")} ${press.dim()}`, "text-destructive"];
    case "plain":
      // A text action in a bar (iOS's Done): no frame of its own, the accent's ink.
      return [`${hover("hover:bg-hover")} ${press.tap()}`, "text-primary"];
  }
};

/** A look whose press dims it (`press.dim`) rather than filling it (`press.tap`). */
const dims = (look: Look) => look === "primary" || look === "danger";

/** A button's frame by size: `control` the default (a dialog's, a page's action, `--button`), `small` a row's or bar's
 * action (`--control-sm`), `chip` a compact one inside dense content (`--control-xs`). Each is drawn at its own size
 * (Material's 40dp button for a finger) and takes the rest of a full target as hit slop on touch. */
type ButtonSize = "control" | "small" | "chip";
const buttonFrames: Record<ButtonSize, { frame: "button" | "control-sm" | "control-xs"; class: string; label: string }> = {
  control: { frame: "button", class: `${buttonHeight} gap-1.5 px-3`, label: type.label },
  small: { frame: "control-sm", class: `${smallHeight} gap-1.5 px-2.5`, label: type.label },
  // Inside dense content its label is that content's size (the meta step), so a chip reads with the text it answers.
  chip: { frame: "control-xs", class: "min-h-(--control-xs) gap-1 px-2", label: type.meta },
};

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: Look;
  size?: ButtonSize;
  icon?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  /** It shows and hides something (a deck of cards): heard as expanded or collapsed, and drawn selected while expanded. */
  expanded?: boolean;
  class?: string;
  shortcut?: string;
  ref?: (node: ViewRef) => void;
}) {
  const look = () => looks(props.variant ?? "secondary");
  const size = () => buttonFrames[props.size ?? "control"];
  return (
    <Base
      onPress={() => (props.onPress(), feedback.pressed())}
      ref={props.ref}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      // A filled look dims under the press; the others ripple on Android where they fill elsewhere.
      android={dims(props.variant ?? "secondary") ? undefined : press.ripple()}
      hitSlop={slopFor(size().frame) || undefined}
      tooltip={props.shortcut ? <Tip label={props.label} shortcut={props.shortcut} /> : undefined}
      class={`${size().class} flex-row items-center justify-center rounded-(--radius-control) ${corners} ${press.give} aria-expanded:bg-selected disabled:opacity-40 ${focusRing} ${look()[0]} ${props.class ?? ""}`}
    >
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.inline} class={look()[1]} />}</If>
      {/* One line: a row of buttons wraps in a narrow room, never a button's label. Never selected with the text around
          it either (a long press in a selectable view). */}
      <Text class={`line-clamp-1 select-none ${size().label} font-medium ${look()[1]}`}>{props.label}</Text>
    </Base>
  );
}

/** An icon button by kind: `control` the default, `bar` in a header or toolbar (the bar's larger icon in the same
 * frame), `chip` a small one inside dense content (a row's trailing action, a field's clear), drawn at `--control-xs`
 * and topped up to a full target with hit slop on touch. */
type IconButtonKind = "control" | "bar" | "chip";
const iconFrames: Record<IconButtonKind, { frame: "control" | "control-xs"; class: string; icon: () => number }> = {
  control: { frame: "control", class: control, icon: () => iconSize.control },
  bar: { frame: "control", class: control, icon: () => iconSize.bar },
  chip: { frame: "control-xs", class: tiny, icon: () => iconSize.inline },
};

/**
 * `class` places it, and may reveal it (`states.reveal()`). `selected`: a toggle that is on (a sidebar shown), drawn
 * as the selection and heard as a pressed toggle; its fill holds under the pointer (`aria-pressed:` outranks `hover:`).
 * `disabled`: it takes no press, is dimmed and is heard as unavailable.
 */
export function IconButton(props: { icon: string; label: string; onPress: () => void; shortcut?: string; kind?: IconButtonKind; selected?: boolean; disabled?: boolean; class?: string }) {
  const kind = () => iconFrames[props.kind ?? "control"];
  const button = () => (
    <Base
      // A toggle sounds as one, turning to the state the press gives it.
      onPress={() => (props.onPress(), props.selected === undefined ? feedback.pressed() : feedback.toggled(!props.selected))}
      disabled={props.disabled}
      accessibilityLabel={props.label}
      accessibilityState={props.selected === undefined ? undefined : { pressed: props.selected }}
      android={{ ripple: { ...press.ripple().ripple, borderless: true } }}
      hitSlop={slopFor(kind().frame) || undefined}
      tooltip={<Tip label={props.label} shortcut={props.shortcut} />}
      class={`group ${kind().class} items-center justify-center rounded-(--radius-control) ${corners} ${hover("hover:bg-hover")} ${press.tap()} ${press.give} aria-pressed:bg-selected disabled:opacity-40 ${focusRing} ${props.class ?? ""}`}
    >
      <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={kind().icon()} class={`text-muted-foreground ${hover("group-hover:text-foreground")}`} />}>
        {(character) => <Text class="select-none text-muted-foreground">{character()}</Text>}
      </If>
    </Base>
  );
  // A bar's button is the window's chrome, as a toolbar's: a pointer's press leaves the keyboard focus where it is
  // (`KeepsFocus`), so showing the sidebar or a panel does not end the composer's editing. Tab still stops at it.
  return <If when={props.kind === "bar"} else={button()}><KeepsFocus class="shrink-0">{button()}</KeepsFocus></If>;
}

/** Takes buttons in macOS order (primary last); Windows reverses them. */
export const inDialogOrder = <T,>(buttons: readonly T[]): T[] => (conventions.dialogButtons === "primary-first" ? [...buttons].reverse() : [...buttons]);
