import { Switch as BaseSwitch } from "nsh/base";
import { Switch as SystemSwitch } from "nsh-system-controls";
import { token, View } from "nsh";
import { conventions } from "../lib/traits";
import { feedback } from "./feedback";
import { Icon } from "./glyph";
import * as icon from "./icon";
import { expressiveSpring, paced } from "./motion";
import { iconSize } from "./scale";
import { focusRing } from "./states";

type Change = (event: { checked: boolean }) => void;
type Drawn = { label: string; checked: boolean; onChange: Change };

/** A drawn switch `height` high takes presses up to a full target's height under a finger (the hit slop rule,
 * `scale.slopFor`); its width is a target already. Read it in a binding. */
const slopAbove = (height: number) => {
  const slop = Math.max(0, (token("target") - height) / 2);
  return { top: slop, bottom: slop };
};

/** The OS's switch where it draws one (`conventions.systemControls`), else Koi's drawn one in the design the OS's own
 * controls follow (`conventions.drawnControls`). */
export function ToggleSwitch(props: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  // Told after the change, so switching Interface sounds on is heard at once.
  const change: Change = ({ checked }) => (props.onChange(checked), feedback.toggled(checked));
  if (conventions.systemControls.switch) return <SystemSwitch accessibilityLabel={props.label} checked={props.checked} onChange={change} />;
  if (conventions.drawnControls === "material") return <MaterialSwitch label={props.label} checked={props.checked} onChange={change} />;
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

/**
 * Material 3 Expressive's switch (m3.material.io, Switch specs): a 52×32 track, outlined in `outline` on
 * surface-container-highest while off, filled with `primary` while on, round a handle that is a 16dp `outline` dot off,
 * a 24dp `on-primary` disc holding a `primary` check on, and 28dp while held. The handle is drawn at 28dp and scaled,
 * so one spring (`expressiveSpring`) moves and grows it from centre to centre (14 and 34 inside the 2dp outline).
 * Koi's roles stand in for Material's: `muted-foreground` is the outline, `muted` the container, `primary` the system's
 * Material You accent where `koi-appearance` reports one (`theme/system.ts`). Disabled, the whole switch fades to 38%.
 *
 * `nsh/base`'s thumb holds nothing, so the check is drawn over the switch where the handle stops when on, and fades in
 * with it; screen readers hear the switch's state, not the mark.
 */
const MaterialSwitch = (props: Drawn) => (
  <BaseSwitch
    accessibilityLabel={props.label}
    checked={props.checked}
    onChange={props.onChange}
    hitSlop={slopAbove(32)}
    class={`rounded-full disabled:opacity-38 ${focusRing}`}
    trackClass={`h-8 w-13 justify-center rounded-full border-2 border-muted-foreground bg-muted transition ${expressiveSpring} motion-reduce:transition-none checked:border-primary checked:bg-primary`}
    thumbClass={`size-7 scale-[0.5714] rounded-full bg-muted-foreground transition ${expressiveSpring} motion-reduce:transition-none checked:translate-x-5 checked:scale-[0.8571] checked:bg-primary-foreground active:scale-100`}
  >
    <View class={`absolute top-2 left-7 transition-opacity ${expressiveSpring} motion-reduce:transition-none`} style={{ opacity: props.checked ? 1 : 0 }}>
      <Icon icon={icon.check} size={iconSize.inline} class="text-primary" />
    </View>
  </BaseSwitch>
);
