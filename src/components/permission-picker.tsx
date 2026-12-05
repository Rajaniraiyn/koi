// The composer's permission mode picker: the session's agent's own modes
// (Claude Code's permission modes, Codex's approval presets), each with its
// icon and what it allows, as the adapter declares them.
import { Text } from "nsh";
import { Shield } from "nsh-icon-lucide";
import type { PermissionMode } from "../host";
import { Menu, MenuTrigger } from "../ui/menu";

export function PermissionPicker(props: {
  /** The session's agent's modes (`permissionModesOf(agent)`). */
  modes: readonly PermissionMode[];
  /** The chosen mode's id. */
  value: string;
  onChange: (mode: string) => void;
  placement?: "top" | "bottom";
  /** Its label shows at every width (Settings); else compact widths show the icon alone. */
  labeled?: boolean;
  /** Whether the composer takes the focus back as it closes (`Menu`'s `refocus`): not in Settings, which has no composer. */
  refocus?: boolean;
}) {
  const chosen = () => props.modes.find((mode) => mode.id === props.value);
  const label = () => chosen()?.label ?? "Default";
  return (
    <If when={props.modes.length}>
      <Menu
        placement={props.placement}
        items={props.modes.map((mode) => ({ id: mode.id, label: mode.label, detail: mode.description, icon: mode.icon ?? Shield, destructive: mode.dangerous, checked: mode.id === props.value }))}
        onSelect={props.onChange}
        refocus={props.refocus}
        accessibilityLabel={`Permission mode: ${label()}`}
        trigger={
          <MenuTrigger
            icon={chosen()?.icon ?? Shield}
            iconClass={chosen()?.dangerous ? "text-destructive" : undefined}
            accessibilityLabel={`Permission mode: ${label()}`}
            chevron
          >
            {/* Compact widths show the icon alone; the label is in the accessibility label. */}
            <Text class={`${props.labeled ? "" : "hidden sm:flex"} shrink text-sm font-medium text-foreground`}>{label()}</Text>
          </MenuTrigger>
        }
      />
    </If>
  );
}
