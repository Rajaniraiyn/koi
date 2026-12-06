// A row swiped sideways on a touch screen to show its action behind it, as
// iOS's and Material's lists do (nsh has no native swipe action): the row
// follows the finger natively (a pan bound to an animated value), rests open
// showing the action, or, swiped on past half its width, runs the action. A
// swipe back closes it. The action is the caller's to confirm (Delete asks in
// the system's alert, as Messages does), so a stray swipe deletes nothing. With
// a pointer the row is as it is: its context menu holds the same action.
import { createAnimatedValue, signal, Text, token, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "nsh-icon";
import type { JSX } from "nsh/jsx-runtime";
import { list } from "./row";
import { iconSize } from "./scale";
import { phone, touch } from "../lib/platform";

export function SwipeRow(props: { label: string; icon: string; onAction: () => void; children: JSX.Element }) {
  if (!touch) return props.children;
  /** How far the row opens: the action's width, two touch targets. */
  const open = 2 * token("control-touch");
  const x = createAnimatedValue(0);
  /** Resting open: the action is over the row where it shows, so a press there reaches it. */
  const opened = signal(false);
  /** The row's width: a release past half of it runs the action. */
  let width = 0;
  const settle = (to: number, velocity?: number) => {
    opened.set(to !== 0);
    void x.spring(to, { velocity });
  };
  const close = () => settle(0);
  const run = () => {
    close();
    props.onAction();
  };
  return (
    <View class={`overflow-hidden ${list.radius}`} onLayout={({ bounds }) => (width = bounds.size.width)}>
      <Button
        onPress={run}
        accessibilityLabel={props.label}
        class={`absolute inset-y-0 right-0 items-center justify-center gap-0.5 bg-destructive ${opened() ? "z-10" : ""}`}
        style={{ width: open }}
      >
        <Icon icon={props.icon} size={iconSize.base} class="text-primary-foreground" />
        <Text class="text-xs font-medium text-primary-foreground">{props.label}</Text>
      </Button>
      <View
        pan={{ x }}
        panActivation={{ activeOffsetX: 10, failOffsetY: 10 }}
        onPanEnd={(e) => {
          // Dragged past half the row (and well past the action), it runs; else a flick decides whether it rests open or shut.
          if ((e.value?.x ?? 0) < -Math.max(1.5 * open, width / 2)) return run();
          const projected = (e.value?.x ?? 0) + e.velocity.x * 0.2;
          settle(projected < -open / 2 ? -open : 0, e.velocity.x);
        }}
        class={phone ? "bg-background" : "bg-sidebar"}
        style={{ translate: [x.interpolate({ inputRange: [-3 * open, 0], outputRange: [-3 * open, 0] }), 0] }}
      >
        {props.children}
      </View>
    </View>
  );
}
