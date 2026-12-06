// A phone's sessions drawer, as phone chat apps have it: full height and edge to edge, it pushes the page aside
// and leaves a blurred, dimmed sliver of it. It follows the finger both ways, opening from a horizontal swipe
// anywhere on the page, and settles with the release's velocity; a press on the sliver or Back closes it.
import { createAnimatedValue, effect, reduceMotion, safeArea, signal, untracked, View, windowSize } from "nsh";
import { BackHandler } from "nsh/mobile";
import type { JSX } from "nsh/jsx-runtime";
import { closeDrawer, drawerOpen } from "./nav";

/** The sliver of the page left beside the open drawer: room to see it is there and to press it. */
const sliver = 72;
const maxWidth = 420;
/** How far ahead a flick carries the drawer when it decides open or shut (seconds of its release velocity). */
const projection = 0.2;

export function PhoneDrawer(props: { drawer: JSX.Element; children: JSX.Element }) {
  const width = () => Math.min(windowSize().width - sliver, maxWidth);
  // How far open, in points: 0 shut, `width()` open. Drags drive it on the UI thread.
  const x = createAnimatedValue(0);
  const clamped = () => x.interpolate({ inputRange: [0, width()], outputRange: [0, width()], extrapolate: "clamp" });
  const shown = () => x.interpolate({ inputRange: [0, width()], outputRange: [0, 1], extrapolate: "clamp" });

  // Whether the drawer's content is mounted: while it is open, moving or dragged, not while it rests shut.
  const out = signal(false);
  // The target the drawer is moving to, so a settle from a drag isn't restarted without its velocity.
  let target = 0;
  const moveTo = (to: number, velocity?: number) => {
    target = to;
    if (to > 0) out.set(true);
    const settled = () => target === 0 && out.set(false);
    if (reduceMotion()) (x.set(to), settled());
    else void x.spring(to, { velocity, stiffness: 420, damping: 42, mass: 1 }).then(settled);
  };
  effect(() => {
    const to = drawerOpen() ? width() : 0;
    untracked(() => to !== target && moveTo(to));
  });
  const release = (value: number | undefined, velocity: number) => {
    const at = Math.max(0, Math.min(value ?? 0, width()));
    x.set(at);
    const open = at + velocity * projection > width() / 2;
    moveTo(open ? width() : 0, velocity);
    drawerOpen.set(open);
  };

  BackHandler.on("press", () => {
    if (!drawerOpen()) return false;
    closeDrawer();
    return true;
  });

  return (
    <View class="flex-1 overflow-hidden bg-background">
      <View
        accessibilityLabel="Sidebar"
        accessibilityElementsHidden={!drawerOpen()}
        importantForAccessibility={drawerOpen() ? "yes" : "no-hide-descendants"}
        pan={{ x }}
        panActivation={{ activeOffsetX: 12, failOffsetY: 12, direction: "left" }}
        onPanEnd={(e) => release(e.value?.x, e.velocity.x)}
        class="absolute inset-y-0 left-0 bg-background"
        style={{ width: width(), paddingTop: safeArea().top, paddingBottom: safeArea().bottom, translate: [x.interpolate({ inputRange: [0, width()], outputRange: [-width(), 0], extrapolate: "clamp" }), 0] }}
      >
        <If when={out()}>{props.drawer}</If>
      </View>
      <View
        pan={{ x }}
        panActivation={{ activeOffsetX: 12, failOffsetY: 12, direction: "right" }}
        onPanStart={() => out.set(true)}
        onPanEnd={(e) => release(e.value?.x, e.velocity.x)}
        class="flex-1"
        style={{ translate: [clamped(), 0] }}
      >
        {props.children}
        {/* The page's sliver while the drawer is out: blurred and dimmed; a press or a swipe back closes it. */}
        <View
          accessibilityLabel="Close sidebar"
          role="button"
          accessibilityElementsHidden={!drawerOpen()}
          onPress={closeDrawer}
          pan={{ x }}
          panActivation={{ activeOffsetX: 12, failOffsetY: 12, direction: "left" }}
          onPanEnd={(e) => release(e.value?.x, e.velocity.x)}
          class="absolute inset-0 bg-scrim"
          style={{ opacity: shown(), backdropFilter: "blur(12px)", pointerEvents: drawerOpen() ? "auto" : "none" }}
        />
      </View>
    </View>
  );
}
