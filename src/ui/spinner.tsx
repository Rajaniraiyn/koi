import { createMotion, View } from "nsh";
import { Icon } from "./glyph";
import { iconSize } from "./scale";
import * as icon from "./icon";

export function Spinner(props: { size?: number; class?: string; label?: string }) {
  // With reduced motion `createMotion` lands without moving.
  const motion = createMotion({ enter: "spin" });
  return (
    <View style={motion.style} accessibilityLabel={props.label}>
      <Icon icon={icon.loading} size={props.size ?? iconSize.inline} class={props.class ?? "text-muted-foreground"} />
    </View>
  );
}
