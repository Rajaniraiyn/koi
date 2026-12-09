// The composer's permission mode: a short flat choice (`Picker`), so the model picker's surface: a sheet for a finger
// in a compact room, an anchored popover otherwise. Each mode shows its icon, name and what it allows; a mode that
// gives up the agent's safeguards is tagged "Risky", its icon and tag in the destructive color, its name plain.
import type { PermissionMode } from "../host";
import { focusComposer } from "../lib/focus";
import { MenuTrigger } from "../ui/menu";
import { Picker } from "../ui/picker";
import { Tip } from "../ui/button";
import * as icon from "../ui/icon";

export function PermissionPicker(props: {
  modes: readonly PermissionMode[];
  value: string;
  onChange: (mode: string) => void;
  placement?: "top" | "bottom";
  labeled?: boolean;
  compact?: boolean;
  /** Whether the composer takes focus back on close (default true). */
  refocus?: boolean;
}) {
  // None chosen: the agent's own default mode, with its icon and name, so Default reads the same everywhere.
  const chosen = () => props.modes.find((mode) => mode.id === props.value) ?? props.modes.find((mode) => mode.isDefault) ?? props.modes[0];
  const label = () => chosen()?.label ?? "Default";
  return (
    <If when={props.modes.length}>
      <Picker
        placement={props.placement}
        value={chosen()?.id}
        choices={props.modes.map((mode) => ({ id: mode.id, label: mode.label, detail: mode.description, icon: mode.icon ?? icon.permission, destructive: mode.dangerous, badge: mode.dangerous ? "Risky" : undefined }))}
        onChange={props.onChange}
        onClose={() => props.refocus !== false && focusComposer()}
        accessibilityLabel={`Permission mode: ${label()}`}
        title="Permission mode"
        trigger={(open) => (
          <MenuTrigger
            onPress={open}
            icon={chosen()?.icon ?? icon.permission}
            iconClass={chosen()?.dangerous ? "text-destructive" : undefined}
            accessibilityLabel={`Permission mode: ${label()}`}
            tooltip={<Tip label={`Permission mode: ${label()}`} detail={chosen()?.description} />}
            // Labelled, a chip: its icon inline with the name, then the disclosure mark; alone, an icon button's icon.
            label={props.labeled || !props.compact ? label() : undefined}
            chevron={props.labeled || !props.compact}
          />
        )}
      />
    </If>
  );
}
