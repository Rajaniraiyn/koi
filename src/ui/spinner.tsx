import { createMotion, View } from "nsh";
import { Icon } from "nsh-icon";
import { LoaderCircle } from "nsh-icon-lucide";
import { iconSize } from "./scale";

export function Spinner(props: { size?: number; class?: string; label?: string }) {
  // With reduced motion `createMotion` lands without moving.
  const motion = createMotion({ enter: "spin" });
  return (
    <View style={motion.style} accessibilityLabel={props.label}>
      <Icon icon={LoaderCircle} size={props.size ?? iconSize.small} class={props.class ?? "text-muted-foreground"} />
    </View>
  );
}
