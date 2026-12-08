import { Switch as BaseSwitch } from "nsh/base";
import { Switch as SystemSwitch } from "nsh-system-controls";
import { conventions } from "../lib/traits";
import { paced } from "./motion";
import { focusRing } from "./states";

export function ToggleSwitch(props: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  const change = ({ checked }: { checked: boolean }) => props.onChange(checked);
  if (conventions.systemControls.switch) return <SystemSwitch accessibilityLabel={props.label} checked={props.checked} onChange={change} />;
  return (
    <BaseSwitch
      accessibilityLabel={props.label}
      checked={props.checked}
      onChange={change}
      class={`rounded-full ${focusRing}`}
      trackClass={`w-11 rounded-full bg-input p-0.5 transition-colors ${paced.state} ease-out motion-reduce:transition-none checked:bg-primary`}
      thumbClass={`size-5 rounded-full bg-white shadow-sm transition-transform ${paced.state} ease-out motion-reduce:transition-none checked:translate-x-5`}
    />
  );
}
