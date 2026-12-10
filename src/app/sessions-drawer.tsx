// The sessions drawer of the stacked layout, as ChatGPT has it: as wide as the window, over the page, which stays where
// it is and goes soft under it, its blur arriving within the finger's first steps. The drawer's content comes in from
// a short way off (`reach` of the width, not the whole width), whole a third of the way in and in focus a little after,
// so a slow drag shows it under the finger and the move reads as the page going out of focus while the drawer comes in.
//
// All of it is one animated value, `x`, the drawer's progress in points (0 shut, `travel()` open), which the finger
// moves 1:1 on the UI thread, opening on the page and closing on the drawer, and Android's back gesture moves too. It
// comes from the leading edge, so in a right-to-left layout (`rightToLeft()`) everything mirrors: `x` runs negative
// (a drag's translation does), and the progress the layers read is `x` turned back (`way`).
// Every layer is bound to it:
// - the page's blur, a stack of backdrop blurs of growing radius whose opacities rise one after another, so it deepens
//   continuously, half there a tenth of the way in (a backdrop's radius is not an animated style; where a shader blurs
//   instead, one shader's radius follows `x`);
// - a tint of the page's background, thickening over the whole way, which the drawer's content reads on;
// - the drawer's content, sliding and fading in;
// - a lighter blur over that content, gone two fifths of the way in, so it comes into focus instead of sliding in sharp.
//
// Gestures, each where it belongs:
// - The shell's page alone opens it, with a swipe toward the trailing edge from a hand on the glass, a finger's or a
//   pen's (`swipe`, spread on that page's content). A page pushed over it keeps its own back swipe (NavStack's), a horizontal scroll inside the page
//   keeps its own drags, and a mouse drags to select text: the drawer has the sessions button for those.
// - Open, it closes with a swipe toward the leading edge, Back (Android's predictive back moves it as the finger
//   goes), Escape, or choosing a session. A keystroke (Escape, Mod+B) shows or shuts it at once: nothing a key does
//   waits on motion.
// Releases settle on a critically damped spring carrying the gesture's velocity; a new touch catches it mid-way.
// Reduced motion: it appears and goes at once, blur and all.
import { cleanup, computed, createAnimatedValue, effect, Keyboard, keymap, reduceMotion, safeArea, Shader, signal, token, untracked, View, windowSize, type AnimatedNode, type AnimatedValue, type PanEvent, type PanActivation } from "nsh";
import { BackHandler } from "nsh/mobile";
import type { JSX } from "nsh/jsx-runtime";
import { direct } from "../lib/input";
import { blurFilter, blurs, blurShader, shaderBlurs } from "../ui/material";
import { structural } from "../ui/motion";
import { rightToLeft, stacked } from "../ui/space";
import { atHome } from "./nav";
import { closeDrawer, drawerKeyed, drawerOpen, escapeDrawer } from "../ui/sidebar-layout";
import { TimesShown } from "../ui/time";

/** How far the drawer's content travels, and the finger with it, of the width (ChatGPT's: about two fifths). */
const reach = 0.42;
/** How far ahead a flick carries the drawer when it decides open or shut (seconds of its release velocity). */
const projection = 0.2;

/**
 * The page's blur, as steps of the progress: each a backdrop blur of `radius` (in full blurs), whole from `to` of the
 * way after rising from nothing at `from`. They overlap, each blurring the ones under it, so the blur deepens
 * continuously: half there a tenth of the way in and whole halfway, as ChatGPT's. A shader's radius moves itself: one
 * step. Without either, none: the tint alone sets the page back.
 */
const pageSteps = shaderBlurs
  ? [{ radius: 1, from: 0, to: 0.5 }]
  : !blurs
    ? []
    : [
        { radius: 0.25, from: 0, to: 0.1 },
        { radius: 0.5, from: 0.05, to: 0.25 },
        { radius: 1, from: 0.15, to: 0.5 },
      ];
/** The page's tint at the drawer's full progress: thinner over a blur, which already sets the page back. */
const tintAlpha = pageSteps.length > 0 ? 0.72 : 0.95;

/** What a view spreads to open the drawer with a swipe: the shell's page content. */
export interface DrawerSwipe {
  readonly pan?: { x: AnimatedValue };
  readonly panActivation: PanActivation;
  readonly onPanStart?: () => void;
  readonly onPanEnd?: (e: PanEvent) => void;
}

const swipe = { activeOffsetX: 12, failOffsetY: 12 } as const;

export function SessionsDrawer(props: {
  /** The sessions. */
  drawer: JSX.Element;
  /** A panel covers the drawer and takes Back first. */
  covered: () => boolean;
  /** The page, given the swipe that opens the drawer from it. */
  children: (swipe: DrawerSwipe) => JSX.Element;
}) {
  const travel = () => reach * windowSize().width;
  // How far open, in points along the layout's direction: 0 shut, `travel()` open (negative from right to left, as a
  // drag's translation is). Drags and the back gesture drive it on the UI thread.
  const x = createAnimatedValue(0);
  /** 1 from left to right, -1 from right to left: `x` is `way() * progress`. */
  const way = () => (rightToLeft() ? -1 : 1);
  /** The progress the layers read: `x` along the layout's direction. */
  const progress = () => (rightToLeft() ? x.mul(-1) : x);
  /**
   * The progress through `at`, its stops of the way (0 shut, 1 open), mapped to `to`. The way starts past the swipe's
   * slop: a drag takes over with the finger already that far (`x` jumps to it), and everything starts from nothing
   * there rather than jumping in with it.
   */
  const along = (at: number[], to: number[]) =>
    progress().interpolate({ inputRange: at.map((a) => swipe.activeOffsetX + a * (travel() - swipe.activeOffsetX)), outputRange: to, extrapolate: "clamp" });

  // Whether it is out: open, moving or dragged (the keyboard goes as it comes out).
  const out = signal(false);
  // Coming out, it takes the page's focus and the keyboard with it, as the finger starts (not given back on close).
  const show = () => {
    if (out()) return;
    out.set(true);
    Keyboard.dismiss();
  };
  // The target it is moving to, so a settle from a drag is not restarted without its velocity.
  let target = 0;
  // At once under reduced motion, or for a keystroke's change (`atOnce`).
  const moveTo = (to: number, velocity?: number, atOnce = false) => {
    target = to;
    if (to > 0) show();
    const settled = () => target === 0 && out.set(false);
    if (atOnce || reduceMotion()) (x.set(way() * to), settled());
    // It settles on the app's structural spring (`motion.ts`), as the panels' page does.
    else void x.spring(way() * to, { ...structural, velocity: velocity === undefined ? undefined : way() * velocity }).then(settled);
  };
  effect(() => {
    const to = drawerOpen() ? travel() : 0;
    untracked(() => {
      const keyed = drawerKeyed();
      drawerKeyed.set(false);
      if (to !== target) moveTo(to, undefined, keyed);
    });
  });
  const release = (e: PanEvent) => {
    const at = Math.max(0, Math.min(way() * (e.value?.x ?? 0), travel()));
    const velocity = way() * e.velocity.x;
    x.set(way() * at);
    const open = at + velocity * projection > travel() / 2;
    moveTo(open ? travel() : 0, velocity);
    drawerOpen.set(open);
  };

  effect(() => {
    if (!drawerOpen() || !stacked() || !atHome() || props.covered()) return;
    cleanup(BackHandler.on("press", () => (closeDrawer(), true)));
    cleanup(
      BackHandler.on("progress", ({ phase, progress }) => {
        if (phase === "start" || phase === "move") x.set(way() * travel() * (1 - progress));
        else if (phase === "cancel") moveTo(travel());
      }),
    );
    cleanup(keymap.bind("escape", escapeDrawer, { when: "always" }));
  });

  // One binding object, so the page's pan is the same while the finger moves.
  const bound = { x };
  // A hand on the glass (a finger, a pen: `direct()`) can draw it out from the page. (nsh #5387: refusing a mouse in a
  // responder would track the drag in JS, not on the UI thread with `pan`, so the pan is gated here instead.) With a mouse or a trackpad the page
  // and the drawer have no pan at all, neither the binding nor its handlers (a release's velocity alone would fling it),
  // so their drags select and scroll, in a narrow desktop window as anywhere.
  const swipeable = () => stacked() && atHome() && !props.covered() && direct();
  const opener: DrawerSwipe = {
    get pan() {
      return swipeable() ? bound : undefined;
    },
    get panActivation(): PanActivation {
      return { ...swipe, direction: rightToLeft() ? "left" : "right" };
    },
    get onPanStart() {
      return swipeable() ? show : undefined;
    },
    get onPanEnd() {
      return swipeable() ? release : undefined;
    },
  };

  // A bar's blur: soft enough that the page still reads as there, under the drawer, not frosted away.
  const radius = () => token("blur-bar");
  // The blurs show while it is out, and while a finger can draw it out: at nothing then, but showing, so the drag's
  // first frames draw them on the UI thread (shown from `onPanStart`, they would miss the finger's first steps and jump
  // in). Otherwise hidden, blurring nothing. The content shows only while it is out, kept out of the focus order and
  // the screen reader's way by its accessibility props and from presses by `pointerEvents` while shut. The content shows
  // on the same terms, so a slow drag draws it under the finger from the first move rather than at the release.
  const blurring = () => (out() || swipeable() ? "visible" : "hidden");
  // Its place follows the finger and stops at the edges: a drag past open, or a flick's spring, never carries it beyond.
  const place = computed(() => progress().interpolate({ inputRange: [0, travel()], outputRange: [-way() * travel(), 0], extrapolate: "clamp" }));
  // Made again only for a new width or direction, not as it opens or the safe area moves (the style reads both).
  const fade = computed(() => along([0, 0.35], [0, 1]));

  // Mounted whenever the layout is stacked, shut with every layer at nothing: the first move of a drag, opening or
  // closing, already moves the views bound to `x`, so the drawer and the blur follow the finger from the start.
  return (
    <View class="flex-1">
      {props.children(opener)}
      <If when={stacked()}>
        <View testID="page-blur" {...still} class="pointer-events-none absolute inset-0" style={{ visibility: blurring() }}>
          {pageSteps.map((step) => (
            <Blur radius={step.radius * radius()} strength={along([step.from, step.to], [0, 1])} />
          ))}
          <View class="absolute inset-0 bg-background" style={{ opacity: along([0, 1], [0, tintAlpha]) }} />
        </View>
        <View
          testID="sessions-drawer"
          accessibilityLabel="Sidebar"
          accessibilityState={{ expanded: drawerOpen() }}
          accessibilityElementsHidden={!drawerOpen()}
          importantForAccessibility={drawerOpen() ? "yes" : "no-hide-descendants"}
          // A finger's or a pen's swipe closes it; a mouse's drag in it selects or scrolls, as on the page (Input axis).
          pan={direct() ? bound : undefined}
          panActivation={{ ...swipe, direction: rightToLeft() ? "right" : "left" }}
          onPanEnd={direct() ? release : undefined}
          class="absolute inset-0"
          style={{
            translate: [place(), 0],
            opacity: fade(),
            visibility: blurring(),
            pointerEvents: drawerOpen() ? "auto" : "none",
            paddingTop: safeArea().top,
            paddingBottom: safeArea().bottom,
            paddingLeft: safeArea().left,
            paddingRight: safeArea().right,
          }}
        >
          {/* Shut, its rows' times wait: they read the time afresh as it comes out. */}
          <TimesShown.Provider value={out}>{props.drawer}</TimesShown.Provider>
        </View>
        <If when={pageSteps.length > 0}>
          <View {...still} class="pointer-events-none absolute inset-0" style={{ visibility: blurring() }}>
            <Blur radius={radius() / 2} strength={along([0, 0.1, 0.4], [0, 0.7, 0])} />
          </View>
        </If>
      </If>
    </View>
  );
}

/** A layer that draws nothing a screen reader or a finger should find. */
const still = { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;

/**
 * A blur of what lies under it, `radius` points at full `strength` (0 to 1, bound to the drawer). A backdrop blur's
 * radius is not an animated style, so it fades in whole; a shader's radius grows with it too.
 */
function Blur(props: { radius: number; strength: AnimatedNode }) {
  if (shaderBlurs)
    return (
      <Shader
        class="absolute inset-0"
        source={blurShader}
        uniforms={{ tint: "transparent", radius: props.strength.mul(props.radius), ramp: 0 }}
        style={{ opacity: props.strength }}
      />
    );
  return <View class="absolute inset-0" style={{ backdropFilter: blurFilter(props.radius), opacity: props.strength }} />;
}
