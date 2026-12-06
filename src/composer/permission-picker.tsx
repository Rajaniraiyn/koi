import { Text } from "nsh";
import { Shield } from "nsh-icon-lucide";
import type { PermissionMode } from "../host";
import { Menu, MenuTrigger } from "../ui/menu";
import { Tip } from "../ui/button";

export function PermissionPicker(props: {
  modes: readonly PermissionMode[];
  value: string;
  onChange: (mode: string) => void;
  placement?: "top" | "bottom";
  labeled?: boolean;
  compact?: boolean;
  /** Whether the composer takes focus back on close (`Menu`'s `refocus`). */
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
            <If when={props.labeled || !props.compact}>
              <Text class="line-clamp-1 shrink text-sm font-medium text-foreground">{label()}</Text>
            </If>
          </MenuTrigger>
        }
      />
    </If>
  );
}
