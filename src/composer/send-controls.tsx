import { cleanup, createMotion, effect, keymap, signal, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button } from "nsh/base";
import { Icon } from "../ui/glyph";
import { followUp, sendKey } from "../theme/preferences";
import { control, iconSize, slopFor } from "../ui/scale";
import { hardwareKeyboard } from "../lib/input";
import { focusRing, hover, press } from "../ui/states";
import { durations, paced } from "../ui/motion";
import { Tip } from "../ui/button";
import { KeepsFocus } from "../ui/actions";
import * as icon from "../ui/icon";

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

/** A filled round button (Send, Stop): a little smaller than a control, whose press reaches past it to a full target
 * (`slopFor("control-sm")`). */
const round = "h-(--control-sm) w-(--control-sm)";

/** Send's slot at the composer's end: a control's frame, as the icon buttons beside it have, so in the pill Send's circle
 * sits as far from the pill's end on every side and shares the end's centre (`scale.ts`'s `pill`), and the mic that
 * takes the slot while there is nothing to send fills it exactly: swapping them moves nothing. */
export function RoundSlot(props: { children: JSX.Element }) {
  return <View class={`${control} items-center justify-center`}>{props.children}</View>;
}

/**
 * Send and Stop are one button whose face swaps (nsh's guides, "A changed glyph swaps, it does not jump"): its fill
 * eases from the accent to the ink over `paced.quick`, and the new glyph grows in from 60 % and clear while the old one
 * is gone, so the change reads as the same control changing its mind, in place. Reduced motion swaps at once.
 */
export function Face(props: { swapped: boolean; children: JSX.Element }) {
  // The face it opened with is simply there: only a swap moves.
  const motion = createMotion(props.swapped ? { enter: { duration: durations.quick, keyframes: { opacity: [0, 1], scale: [0.6, 1] } } } : {});
  return <View style={motion.style}>{props.children}</View>;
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
  const stops = () => props.busy && props.stoppable && props.empty;
  const sendLabel = () => (props.busy ? intentLabel() : "Send");
  // Whether the face has swapped since the button was made: read as each face is made.
  const opened = untracked(stops);
  let swapped = false;
  const swap = () => untracked(() => (swapped ||= stops() !== opened));
  // A pointer's press leaves the focus in the text (`KeepsFocus`): sending, the next prompt is typed at once, as in
  // ChatGPT's and Claude's desktop apps.
  return (
    <KeepsFocus class="shrink-0">
      <Button
        accessibilityLabel={stops() ? "Stop" : sendLabel()}
        accessibilityState={stops() ? { busy: props.stopping } : undefined}
        disabled={stops() ? props.stopping : props.empty || props.disabled}
        onPress={() => (stops() ? props.onStop() : props.onSend())}
        tooltip={
          stops() ? (
            <Tip label={props.stopping ? "Stopping…" : "Stop"} shortcut={props.stopping ? undefined : "escape"} />
          ) : (
            <Tip label={sendLabel()} shortcut={sendKey()} detail={props.busy && hardwareKeyboard() ? `${keymap.label(otherIntentKey)} ${otherLabel()}` : undefined} />
          )
        }
        hitSlop={slopFor("control-sm")}
        // Nothing to send is the button's disabled state (content/state): its fill and ink follow it natively.
        class={`group ${round} items-center justify-center rounded-full transition-colors ${paced.quick} ease-out motion-reduce:transition-none ${stops() ? "bg-foreground disabled:opacity-40" : "bg-primary disabled:bg-selected"} ${hover("hover:opacity-90")} ${press.dim()} ${press.give} ${focusRing}`}
      >
        <If
          when={stops()}
          else={
            <Face swapped={swap()}>
              <Icon icon={icon.send} size={iconSize.control} class="text-primary-foreground group-disabled:text-muted-foreground" />
            </Face>
          }
        >
          <Face swapped={swap()}>
            <View class="size-2.5 rounded-xs bg-background" />
          </Face>
        </If>
      </Button>
    </KeepsFocus>
  );
}
