import { Text, View } from "nsh";
import { Button } from "../ui/button";
import { type } from "../ui/type";

export function FailedTurn(props: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" class="flex-row items-start gap-3 rounded-(--radius) border-(length:--hairline) border-border bg-down-tint px-3 py-2">
      <Text class={`min-w-0 flex-1 py-1 ${type.body} text-destructive`}>{props.message}</Text>
      <Button label="Retry" disabled={props.retrying} onPress={props.onRetry} />
    </View>
  );
}
