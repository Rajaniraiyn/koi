// A button: an action, in one of the app's variants, with an optional leading
// icon. Its look is the theme's. `inDialogOrder` lays a dialog's buttons out as
// the system does: the primary action last (macOS, GNOME, iOS, Android, the
// web), or first on Windows (Fluent).
import { platform, Text } from "nsh";
import { Button as Base } from "nsh/base";
import { Icon } from "nsh-icon";
import { controlHeight, iconSize } from "./scale";

const looks = {
  primary: ["bg-primary hover:opacity-90", "text-primary-foreground"],
  secondary: ["border border-border bg-field hover:bg-hover", "text-foreground"],
  ghost: ["hover:bg-hover", "text-foreground"],
  danger: ["border border-destructive hover:bg-down-tint", "text-destructive"],
};

export function Button(props: { label: string; onPress: () => void; variant?: keyof typeof looks; icon?: string; disabled?: boolean; accessibilityLabel?: string; class?: string }) {
  const look = () => looks[props.variant ?? "secondary"];
  return (
    <Base
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      class={`${controlHeight} flex-row items-center justify-center gap-1.5 rounded-(--radius-control) px-3 active:opacity-70 disabled:opacity-40 ${look()[0]} ${props.class ?? ""}`}
    >
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.base} class={look()[1]} />}</If>
      <Text class={`text-sm font-medium ${look()[1]}`}>{props.label}</Text>
    </Base>
  );
}

/** A dialog's or a toolbar's buttons, given as macOS orders them (the primary action last), in the order this system puts them. */
export const inDialogOrder = <T,>(buttons: readonly T[]): T[] => (platform.os === "windows" ? [...buttons].reverse() : [...buttons]);
