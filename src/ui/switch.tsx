import { Switch as BaseSwitch } from "nsh/base";
import { Switch as SystemSwitch } from "nsh-system-controls";
import { token } from "nsh";
import { conventions } from "../lib/traits";
import { paced } from "./motion";
import { focusRing } from "./states";

/** The drawn switch's height, its thumb (`size-5`) in the track's padding (`p-0.5`); its width (`w-11`) is a target already.
 * Under a finger it takes presses up to a full target's height (the hit slop rule, `scale.slopFor`). */
const drawnHeight = 24;
const slop = () => Math.max(0, (token("target") - drawnHeight) / 2);

export function ToggleSwitch(props: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  const change = ({ checked }: { checked: boolean }) => props.onChange(checked);
  if (conventions.systemControls.switch) return <SystemSwitch accessibilityLabel={props.label} checked={props.checked} onChange={change} />;
  return (
    <BaseSwitch
      accessibilityLabel={props.label}
      checked={props.checked}
      onChange={change}
      hitSlop={{ top: slop(), bottom: slop() }}
      class={`rounded-full ${focusRing}`}
      trackClass={`w-11 rounded-full bg-input p-0.5 transition-colors ${paced.state} ease-out motion-reduce:transition-none checked:bg-primary`}
      thumbClass={`size-5 rounded-full bg-white shadow-sm transition-transform ${paced.state} ease-out motion-reduce:transition-none checked:translate-x-5`}
    />
  );
}
