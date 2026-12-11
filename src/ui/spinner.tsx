import { Icon } from "./glyph";
import { iconSize } from "./scale";
import * as icon from "./icon";

/**
 * The loading icon turning once a second, forever: one icon with the `animate-spin` class, which the platform runs natively
 * (a single node, one animation). Not a view with a motion's ten animated channels around the icon, which cost 21 mount
 * items to the icon's 5 (`sidebar/row-budget.test.tsx`). With reduced motion it stands still.
 */
export function Spinner(props: { size?: number; class?: string; label?: string }) {
  return <Icon icon={icon.loading} size={props.size ?? iconSize.inline} label={props.label} class={`animate-spin motion-reduce:animate-none ${props.class ?? "text-muted-foreground"}`} />;
}
