// The composer's permission mode picker: the session's agent's own modes
// (Claude Code's permission modes, Codex's approval presets), each with its
// icon and what it allows, as the adapter declares them. A choice of one with
// what each does under it: drawn on the desktops and the web (the OS's own
// pop-up would drop the descriptions), the system's menu on iOS and Android
// (`Menu`). Compact (a narrow composer) it is its icon alone; its tooltip, on
// the desktops, names the mode and says what it allows.
import { Text } from "nsh";
import { Tip } from "../ui/icon-button";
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
  /** Its label shows at every width (Settings). */
  labeled?: boolean;
  /** A narrow composer: the icon alone, unless `labeled`. */
  compact?: boolean;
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
            tooltip={<Tip label={`Permission mode: ${label()}`} detail={chosen()?.description} />}
            chevron
          >
            {/* Compact, the icon alone: the label is in the accessibility label and the tooltip. */}
            <If when={props.labeled || !props.compact}>
              <Text class="line-clamp-1 shrink text-sm font-medium text-foreground">{label()}</Text>
            </If>
          </MenuTrigger>
        }
      />
    </If>
  );
}
