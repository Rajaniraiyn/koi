// The last lines of a turn: while the agent works, a turning ring and how long it
// has been at it; if it ended in an error, what the agent said and Retry.
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { small, smallHeight } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { elapsed } from "./runs";
import { focusRing } from "../ui/states";

/** The timeline's last line while the agent works. */
export function Working(props: { seconds: number }) {
  return (
    <View accessibilityLiveRegion="polite" class={`${smallHeight} flex-row items-center gap-2`}>
      <Spinner />
      <Text class="text-sm text-muted-foreground tabular-nums">{`Working for ${elapsed(props.seconds)}`}</Text>
    </View>
  );
}

/** A turn that ended in an error: what the agent said, and Retry, which runs the turn again for its prompt. */
export function FailedTurn(props: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" class="flex-row items-start gap-3 rounded-(--radius) border border-border bg-down-tint px-3 py-2">
      <Text class="min-w-0 flex-1 py-1 text-sm text-destructive">{props.message}</Text>
      <Button
        accessibilityLabel="Retry"
        disabled={props.retrying}
        onPress={props.onRetry}
        class={`${small} items-center justify-center rounded-(--radius-control) border border-border bg-field px-3 hover:bg-hover active:opacity-70 disabled:opacity-40 ${focusRing}`}
      >
        <Text class="text-sm font-medium text-foreground">Retry</Text>
      </Button>
    </View>
  );
}
