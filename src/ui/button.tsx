import { keymap, Text, View } from "nsh";
import { Button as Base, Tooltip } from "nsh/base";
import { Icon } from "nsh-icon";
import { glyph } from "./glyph";
import { control, controlHeight, iconSize, tiny } from "./scale";
import { Shortcut } from "./shortcut";
import { focusRing, hover } from "./states";
import { windows } from "../lib/platform";

export const Tip = (props: { label: string; shortcut?: string; detail?: string }) => (
  <Tooltip class="max-w-72 gap-0.5 rounded-(--radius-control) border border-border bg-popover px-2 py-1 shadow-sm">
    <View class="flex-row gap-2">
      <Text class="shrink text-xs text-popover-foreground">{props.label}</Text>
      <If when={props.shortcut}>{(shortcut) => <Shortcut label={keymap.label(shortcut())} />}</If>
    </View>
    <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
  </Tooltip>
);

const looks = {
  primary: [`bg-primary ${hover("hover:opacity-90")}`, "text-primary-foreground"],
  secondary: [`border border-border bg-field ${hover("hover:bg-hover")}`, "text-foreground"],
  ghost: [hover("hover:bg-hover"), "text-foreground"],
  danger: [`border border-destructive ${hover("hover:bg-down-tint")}`, "text-destructive"],
} as const;

export function Button(props: { label: string; onPress: () => void; variant?: keyof typeof looks; icon?: string; disabled?: boolean; accessibilityLabel?: string; class?: string; shortcut?: string }) {
  const look = () => looks[props.variant ?? "secondary"];
  return (
    <Base
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={props.shortcut ? <Tip label={props.label} shortcut={props.shortcut} /> : undefined}
      class={`${controlHeight} flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-3 active:opacity-70 disabled:opacity-40 ${focusRing} ${look()[0]} ${props.class ?? ""}`}
    >
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.base} class={look()[1]} />}</If>
      <Text class={`text-sm font-medium ${look()[1]}`}>{props.label}</Text>
    </Base>
  );
}

/** `class` places it, and may reveal it (`states.revealed`). */
export const IconButton = (props: { icon: string; label: string; onPress: () => void; shortcut?: string; small?: boolean; class?: string }) => (
  <Base
    onPress={props.onPress}
    accessibilityLabel={props.label}
    hitSlop={props.small ? 4 : undefined}
    tooltip={<Tip label={props.label} shortcut={props.shortcut} />}
    class={`group ${props.small ? tiny : control} items-center justify-center rounded-(--radius-control) ${hover("hover:bg-hover")} active:bg-selected ${focusRing} ${props.class ?? ""}`}
  >
    <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={props.small ? iconSize.small : iconSize.base} class={`text-muted-foreground ${hover("group-hover:text-foreground")}`} />}>
      {(character) => <Text class="text-muted-foreground">{character()}</Text>}
    </If>
  </Base>
);

/** Takes buttons in macOS order (primary last); Windows reverses them. */
export const inDialogOrder = <T,>(buttons: readonly T[]): T[] => (windows ? [...buttons].reverse() : [...buttons]);
