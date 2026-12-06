import { cleanup, effect, keymap, signal, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowUp } from "nsh-icon-lucide";
import { followUp, sendKey } from "../settings/preferences";
import { iconSize } from "../ui/scale";
import { touch } from "../lib/platform";
import { focusRing } from "../ui/states";
import { Tip } from "../ui/button";

/** How long a pressed Stop holds while the turn goes on, before it can be pressed again. */
const stopGrace = 5000;
/** Sends what is typed as the other follow-up while the agent works (queued instead of steering, or the other way). */
const otherIntentKey = "alt+enter";

/** What a send asks for: a prompt now, or while the agent works, to steer its turn or to wait for the next. */
export type SendIntent = "send" | "steer" | "queue";

export const otherIntent = (): SendIntent => (followUp() === "steer" ? "queue" : "steer");

/** Stop with a hold, so a second press cannot land on the Send that takes its place. */
export function holdStop(busy: () => boolean, onStop: () => (() => void) | undefined) {
  const stopping = signal(false);
  let unheard: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(unheard));
  effect(() => {
    if (!busy()) (stopping.set(false), clearTimeout(unheard));
  });
  return {
    stopping,
    stop() {
      const run = onStop();
      if (!run || stopping()) return;
      stopping.set(true);
      unheard = setTimeout(() => stopping.set(false), stopGrace);
      run();
    },
  };
}

export function SendControls(props: {
  busy: boolean;
  empty: boolean;
  disabled?: boolean;
  /** A draft has no turn to stop. */
  stoppable: boolean;
  stopping: boolean;
  onStop: () => void;
  onSend: () => void;
}) {
  const intentLabel = () => (followUp() === "queue" ? "Queue for when the turn ends" : "Steer the running turn");
  const otherLabel = () => (followUp() === "queue" ? "steers the running turn instead" : "queues it for when the turn ends");
  const off = () => props.empty || props.disabled;
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={props.busy && props.stoppable}>
        <Button
          accessibilityLabel="Stop"
          accessibilityState={{ busy: props.stopping }}
          disabled={props.stopping}
          onPress={props.onStop}
          tooltip={<Tip label={props.stopping ? "Stopping…" : "Stop"} shortcut={props.stopping ? undefined : "escape"} />}
          class={`size-8 items-center justify-center rounded-full bg-foreground hover:opacity-90 active:opacity-75 disabled:opacity-40 ${focusRing}`}
        >
          <View class="size-2.5 rounded-xs bg-background" />
        </Button>
      </If>
      <If when={!props.busy || !props.empty}>
        <Button
          accessibilityLabel={props.busy ? intentLabel() : "Send"}
          disabled={off()}
          onPress={props.onSend}
          tooltip={<Tip label={props.busy ? intentLabel() : "Send"} shortcut={sendKey()} detail={props.busy && !touch ? `${keymap.label(otherIntentKey)} ${otherLabel()}` : undefined} />}
          class={`size-8 items-center justify-center rounded-full bg-primary hover:opacity-90 active:opacity-75 disabled:bg-selected ${focusRing}`}
        >
          <Icon icon={ArrowUp} size={iconSize.base} class={off() ? "text-muted-foreground" : "text-primary-foreground"} />
        </Button>
      </If>
    </View>
  );
}
