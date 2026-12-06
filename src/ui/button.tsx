import { keymap, Text, View } from "nsh";
import { Button as Base, Tooltip } from "nsh/base";
import { glyph, Icon } from "./glyph";
import { Surface } from "./material";
import { buttonHeight, control, iconSize, slopFor, smallHeight, tiny } from "./scale";
import { Shortcut } from "./shortcut";
import { focusRing, hover } from "./states";
import { type } from "./type";
import { conventions } from "../lib/traits";

export const Tip = (props: { label: string; shortcut?: string; detail?: string }) => (
  <Tooltip class="max-w-72">
    <Surface kind="tip" class="gap-0.5 rounded-(--radius-control) px-2 py-1">
      <View class="flex-row gap-2">
        <Text class="shrink text-xs text-popover-foreground">{props.label}</Text>
        <If when={props.shortcut}>{(shortcut) => <Shortcut label={keymap.label(shortcut())} />}</If>
      </View>
      <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
    </Surface>
  </Tooltip>
);

const looks = {
  primary: [`bg-primary ${hover("hover:opacity-90")}`, "text-primary-foreground"],
  secondary: [`border border-border bg-field ${hover("hover:bg-hover")}`, "text-foreground"],
  ghost: [hover("hover:bg-hover"), "text-foreground"],
  danger: [`border border-destructive ${hover("hover:bg-down-tint")}`, "text-destructive"],
} as const;

/** A button's frame by size: `control` the default (a dialog's, a page's action, `--button`), `small` a row's or bar's
 * action (`--control-sm`), `chip` a compact one inside dense content (`--control-xs`). Each is drawn at its own size
 * (Material's 40dp button for a finger) and takes the rest of a full target as hit slop on touch. */
type ButtonSize = "control" | "small" | "chip";
const buttonFrames: Record<ButtonSize, { frame: "button" | "control-sm" | "control-xs"; class: string }> = {
  control: { frame: "button", class: `${buttonHeight} gap-1.5 px-3` },
  small: { frame: "control-sm", class: `${smallHeight} gap-1.5 px-2.5` },
  chip: { frame: "control-xs", class: "min-h-(--control-xs) gap-1 px-2" },
};

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: keyof typeof looks;
  size?: ButtonSize;
  icon?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  class?: string;
  shortcut?: string;
}) {
  const look = () => looks[props.variant ?? "secondary"];
  const size = () => buttonFrames[props.size ?? "control"];
  return (
    <Base
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={slopFor(size().frame) || undefined}
      tooltip={props.shortcut ? <Tip label={props.label} shortcut={props.shortcut} /> : undefined}
      class={`${size().class} flex-row items-center justify-center rounded-(--radius-control) active:opacity-70 disabled:opacity-40 ${focusRing} ${look()[0]} ${props.class ?? ""}`}
    >
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.inline} class={look()[1]} />}</If>
      <Text class={`${type.label} font-medium ${look()[1]}`}>{props.label}</Text>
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

/** `class` places it, and may reveal it (`states.revealed`). */
export function IconButton(props: { icon: string; label: string; onPress: () => void; shortcut?: string; kind?: IconButtonKind; class?: string }) {
  const kind = () => iconFrames[props.kind ?? "control"];
  return (
    <Base
      onPress={props.onPress}
      accessibilityLabel={props.label}
      hitSlop={slopFor(kind().frame) || undefined}
      tooltip={<Tip label={props.label} shortcut={props.shortcut} />}
      class={`group ${kind().class} items-center justify-center rounded-(--radius-control) ${hover("hover:bg-hover")} active:bg-selected ${focusRing} ${props.class ?? ""}`}
    >
      <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={kind().icon()} class={`text-muted-foreground ${hover("group-hover:text-foreground")}`} />}>
        {(character) => <Text class="text-muted-foreground">{character()}</Text>}
      </If>
    </Base>
  );
}

/** Takes buttons in macOS order (primary last); Windows reverses them. */
export const inDialogOrder = <T,>(buttons: readonly T[]): T[] => (conventions.dialogButtons === "primary-first" ? [...buttons].reverse() : [...buttons]);
