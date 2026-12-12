// The sessions drawer of the stacked layout, as ChatGPT has it: as wide as the window, over the page, which stays where
// it is and goes soft under it, the blur growing with the finger. The drawer's content comes in from
// the whole way with the finger, sharp, fading in (`fadeAt`/`fadeTo`) over the blurred page, so the
// move reads as the page going out of focus while the drawer comes in.
//
// All of it is one animated value, the drawer's progress in points (0 shut, `travel()` open), which an edge page
// (`edge-page.ts`) owns: the finger moves it 1:1 on the UI thread, opening on the page and closing on the drawer, and
// Android's back gesture moves it too. It comes from the leading edge, so in a right-to-left layout everything mirrors
// (`way`). Every layer is bound to its progress:
// - the page's blur and a light tint of its ground, which the drawer's content reads on: a `ProgressiveBlur` band swept
//   in from the leading edge over the whole way (`blurBy`), whole behind its front and falling off ahead of it over
//   `rungs` masked blurs, each adding a little to the last, so the front moves with the finger with no glow at its
//   edge, and the page lies evenly and wholly blurred once the drawer is open. Only the page: the sessions stay sharp;
// - the drawer's content, sliding and fading in.
//
// Gestures, each where it belongs:
// - The shell's page alone opens it, with a swipe toward the trailing edge from a hand on the glass, a finger's or a
//   pen's (`swipe`, spread on that page's content). A page pushed over it keeps its own back swipe (NavStack's), a horizontal scroll inside the page
//   keeps its own drags, and a mouse drags to select text: the drawer has the sessions button for those.
// - Open, it closes with a swipe toward the leading edge, Back (Android's predictive back moves it as the finger
//   goes), Escape, or choosing a session. A keystroke (Escape, Mod+B) shows or shuts it at once: nothing a key does
//   waits on motion.
// - With a pointer (a mouse or a trackpad: the Input axis, not the window's width) the drawer is a panel of the sidebar's
//   width and the page stays in view beside it, as a scrim: a press there shuts it, since a pointer has no swipe. A
//   finger's or a pen's drawer is as wide as the window and has no beside.
// Releases settle on a critically damped spring carrying the gesture's velocity; a new touch catches it mid-way.
// Reduced motion: it appears and goes at once, blur and all; a drag still grows the blur in place.
import { cleanup, computed, effect, Keyboard, keymap, safeArea, token, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { direct } from "../lib/input";
import { createEdgePage, edgeSwipe, type EdgeSwipe } from "../ui/edge-page";
import { blurPath, ProgressiveBlur } from "../ui/progressive-blur";
import { rightToLeft, stacked } from "../ui/space";
import { atHome } from "./nav";
import { closeDrawer, drawerKeyed, drawerOpen, drawerPanel, escapeDrawer } from "../ui/sidebar-layout";
import { TimesShown } from "../ui/time";

/** How far the finger travels to open it, of the width (ChatGPT's: about two fifths). */
const reach = 0.42;
// Measured from 60 fps recordings of ChatGPT's drawer and Koi's under the same scripted drag (frames 83 ms apart): the
// sessions slide the whole way with the finger (their rows clipped at the leading edge until about four fifths) and are
// faintly there early; only the page behind them blurs, the sessions stay sharp.
/** How far in the way the page's blur has swept the whole page: most of it, so its front moves with the finger, and
 * the page lies even and whole a little before the sessions are, so their last rows never come in over sharp text. */
const blurBy = 0.85;
/** The blurs the band's falloff is drawn with: enough that each adds little to the last, so its front shows no line. */
const rungs = 6;
/** The sessions' opacity along the way: faint while the blur's front is still crossing the page (their rows span the
 * width, over text not yet blurred), reading from three fifths, whole at the end. */
const fadeAt = [0, 0.25, 0.6, 0.9, 1];
const fadeTo = [0, 0.15, 0.6, 0.95, 1];

/** Whether the page blurs here: without, the tint alone sets the page back. */
const pageBlurs = blurPath(true) !== "tint";
/** The spring a release settles on: critically damped, as the structural one, and stiffer, so a release lands in about
 * 120 ms to the eye as ChatGPT's does (the structural spring's takes about twice that). */
const release = { stiffness: 1100, damping: 66, mass: 1 };
/** Of the window's width, the most a pointer's panel takes: the rest is the page, beside it, that a press shuts. */
const panelShare = 0.8;
/** The page's tint toward its own ground at the drawer's full progress: light over a blur, so the page sets back
 * without a grey wash or a dark scrim (ChatGPT's stays its own dark under the sessions). */
const tintColor = "background";
const tintAlpha = pageBlurs ? 0.35 : 0.95;

/** What a view spreads to open the drawer with a swipe: the shell's page content. */
export type DrawerSwipe = EdgeSwipe;

export function SessionsDrawer(props: {
  /** The sessions. */
  drawer: JSX.Element;
  /** A panel covers the drawer and takes Back first. */
  covered: () => boolean;
  /** The page, given the swipe that opens the drawer from it. */
  children: (swipe: DrawerSwipe) => JSX.Element;
}) {
  const travel = () => reach * windowSize().width;
  // Open, and nothing over it takes Back first: Back, Escape and a swipe shut it.
  const closable = () => drawerOpen() && stacked() && atHome() && !props.covered();
  const edge = createEdgePage({
    extent: travel,
    shut: "origin",
    open: drawerOpen,
    setOpen: drawerOpen.set,
    // A keystroke's change (Escape, Mod+B) shows or shuts it at once, nothing a key does waits on motion.
    atOnce: () => {
      const keyed = drawerKeyed();
      drawerKeyed.set(false);
      return keyed;
    },
    // Coming out, it takes the page's focus and the keyboard with it, as the finger starts (not given back on close).
    onOut: () => Keyboard.dismiss(),
    back: { when: closable, press: closeDrawer },
    spring: release,
    // A drag of a third of the way opens it, or shuts it from open, as ChatGPT's does (it opens after 43% where a half
    // threshold fell back shut).
    threshold: 1 / 3,
  });
  const { out, position: progress, way } = edge;
  /**
   * The progress through `at`, its stops of the way (0 shut, 1 open), mapped to `to`. The way starts past the swipe's
   * slop: a drag takes over with the finger already that far (`x` jumps to it), and everything starts from nothing
   * there rather than jumping in with it.
   */
  const along = (at: number[], to: number[]) =>
    progress().interpolate({ inputRange: at.map((a) => edgeSwipe.activeOffsetX + a * (travel() - edgeSwipe.activeOffsetX)), outputRange: to, extrapolate: "clamp" });

  effect(() => {
    if (closable()) cleanup(keymap.bind("escape", escapeDrawer, { when: "always" }));
  });

  // The shell's page alone opens it, from a hand on the glass, while nothing covers it.
  const canOpen = () => stacked() && atHome() && !props.covered();
  const swipeable = () => canOpen() && direct();
  const opener = edge.swipe(true, canOpen);
  const closer = edge.swipe(false);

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
  const fade = computed(() => along(fadeAt, fadeTo));
  // The page's blur and tint sweep in over `blurBy` of the way.
  const blur = computed(() => along([0, blurBy], [0, 1]));
  const panel = drawerPanel;
  const panelWidth = () => Math.min(token("sidebar-width"), panelShare * windowSize().width);

  // Mounted whenever the layout is stacked, shut with every layer at nothing: the first move of a drag, opening or
  // closing, already moves the views bound to its progress, so the drawer and the blur follow the finger from the start.
  return (
    <View class="flex-1">
      {props.children(opener)}
      <If when={stacked()}>
        <ProgressiveBlur
          testID="page-blur"
          edge="leading"
          progress={blur()}
          radius={radius()}
          rungs={rungs}
          tint={{ color: tintColor, alpha: tintAlpha, from: 0 }}
          class="absolute inset-0"
          style={{ visibility: blurring() }}
        />
        <If when={panel() && drawerOpen()}>
          {/* The page beside the panel: a press shuts the drawer. A button, so a keyboard and a screen reader find it too. */}
          <Button
            testID="drawer-scrim"
            accessibilityLabel="Close sidebar"
            class="absolute inset-y-0"
            style={{ [rightToLeft() ? "left" : "right"]: 0, width: windowSize().width - panelWidth() }}
            onPress={closeDrawer}
          />
        </If>
        <View
          testID="sessions-drawer"
          accessibilityLabel="Sidebar"
          accessibilityState={{ expanded: drawerOpen() }}
          accessibilityElementsHidden={!drawerOpen()}
          importantForAccessibility={drawerOpen() ? "yes" : "no-hide-descendants"}
          // A finger's or a pen's swipe closes it; a mouse's drag in it selects or scrolls, as on the page (Input axis).
          {...closer}
          class={panel() ? "absolute inset-y-0" : "absolute inset-0"}
          style={{
            width: panel() ? panelWidth() : undefined,
            [rightToLeft() ? "right" : "left"]: panel() ? 0 : undefined,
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
      </If>
    </View>
  );
}
