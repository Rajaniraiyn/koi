import { Switch as BaseSwitch } from "nsh/base";
import { Switch as SystemSwitch } from "nsh-system-controls";
import { token } from "nsh";
import { conventions } from "../lib/traits";
import { feedback } from "./feedback";
import { paced } from "./motion";
import { focusRing } from "./states";

type Change = (event: { checked: boolean }) => void;
type Drawn = { label: string; checked: boolean; onChange: Change };

/** A drawn switch `height` high takes presses up to a full target's height under a finger (the hit slop rule,
 * `scale.slopFor`); its width is a target already. Read it in a binding. */
const slopAbove = (height: number) => {
  const slop = Math.max(0, (token("target") - height) / 2);
  return { top: slop, bottom: slop };
};

/** The OS's switch where it draws one (`conventions.systemControls`: UIKit's, AppKit's, Android's Material 3 switch),
 * else Koi's own. */
export function ToggleSwitch(props: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  // Told after the change, so the feedback follows the switch's new state.
  const change: Change = ({ checked }) => (props.onChange(checked), feedback.toggled(checked));
  if (conventions.systemControls.switch) return <SystemSwitch accessibilityLabel={props.label} checked={props.checked} onChange={change} />;
  return <KoiSwitch label={props.label} checked={props.checked} onChange={change} />;
}

/** Koi's own: a 44×24 track (`w-11`, a `size-5` thumb in its `p-0.5`) whose thumb slides across as it turns on. */
const KoiSwitch = (props: Drawn) => (
  <BaseSwitch
    accessibilityLabel={props.label}
    checked={props.checked}
    onChange={props.onChange}
    hitSlop={slopAbove(24)}
    class={`rounded-full ${focusRing}`}
    trackClass={`w-11 rounded-full bg-input p-0.5 transition-colors ${paced.state} ease-out motion-reduce:transition-none checked:bg-primary`}
    thumbClass={`size-5 rounded-full bg-white shadow-sm transition-transform ${paced.state} ease-out motion-reduce:transition-none checked:translate-x-5`}
  />
);
