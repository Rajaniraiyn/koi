// The sessions drawer of the stacked layout, as ChatGPT's is on Android: a focus pull, not a page that slides. The
// conversation stays where it is and goes soft as the finger moves (blurred, never darkened), and the sessions come in over it, as wide as
// the window, fading in from a short way off to the left, with no edge, sliver or shadow.
//
// All of it is one animated value, the drawer's progress in points (0 shut, `distance` open), which an edge page
// (`edge-page.ts`) owns: the finger moves it 1:1 on the UI thread, a release settles it on the structural spring with the
// gesture's velocity, and Android's back gesture moves it back as the finger goes. The way is a distance of the finger's,
// not a share of the window: ChatGPT's is whole after about 170 points whatever the width, so a short drag does it, and
// nothing bound to it depends on the window's width (a resize re-derives none of it). It starts from the leading edge, so in
// a right-to-left layout everything mirrors (`way`). Every layer is bound to its progress, with no JS per frame, and only
// the conversation is ever blurred:
// - the conversation's blur: a `ProgressiveBlur` whose band moves with the finger from the leading edge: strongest
//   behind the front, falling off ahead of it, the front across the page by `sweepBy` of the way, so the blur is even
//   and whole at the end. It only ever grows with the progress;
// - the sessions' own layer: its opacity along `fadeAt`/`fadeTo` (faint until the page is blurred), and its place, from `slide` points off to nothing.
//
// Gestures, each where it belongs:
// - The conversation's page alone opens it, with a swipe toward the trailing edge from a hand on the glass, a finger's or
//   a pen's, starting anywhere on it (`swipe`, spread on the page's content). The panels' page is a route over it, which
//   keeps the system's own back swipe; the panels' swipe goes the other way (`panels/phone.tsx`), a horizontal scroll
//   inside the page keeps its own drags, and a mouse drags to select text: the drawer has the sessions button for those.
// - Open, it closes with a swipe toward the leading edge, Back (Android's predictive back moves it as the finger
//   goes), Escape, or choosing a session. A keystroke (Escape, Mod+B) shows or shuts it at once: nothing a key does
//   waits on motion.
// Releases settle on a critically damped spring carrying the gesture's velocity; a new touch catches it mid-way.
// Reduced motion: it appears and goes at once, blur and all.
import { cleanup, computed, effect, Keyboard, keymap, safeArea, token, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { createEdgePage, edgeSwipe, type EdgeSwipe } from "../ui/edge-page";
import { blurPath, ProgressiveBlur } from "../ui/progressive-blur";
import { ResizeHandle } from "../ui/resize-handle";
import { stacked } from "../ui/space";
import { TimesShown } from "../ui/time";
import { gap, headerHeight } from "../ui/title-bar";
import { closeDrawer, drawerKeyed, drawerOpen, dragSidebar, escapeDrawer, nudgeSidebar, resetSidebar, sidebarDocked, sidebarLaidOut, sidebarWidth } from "../ui/sidebar-layout";
import { atHome, atShell } from "./nav";

/** How far the finger goes for the drawer to be open, in points. */
const distance = 168;
/** The blur's radius, in bar blurs: its text goes soft but keeps its shape, as ChatGPT's does. */
const heavy = 1.2;
/** Whether the conversation blurs here: without, the tint alone sets it back. */
const pageBlurs = blurPath(true) !== "tint";
/** How far along the way the blur's front has crossed the page: most of it, so the front is seen moving with the finger,
 * and whole just as the sessions are. */
const sweepBy = 0.85;
/** No darkening where the conversation blurs, as ChatGPT's (its brightness only rises as the sessions come): the blur
 * alone sets it back. Where nothing blurs, the ground's tint is all there is to set it back. */
const tint = pageBlurs ? false : { alpha: 0.95, from: 0 };
/** Backdrop blurs in the band's falloff where masks draw it: fine enough that it shows no steps as the finger moves. */
const sweepSteps = 6;
/** How far the sessions come in from, in points. */
const slide = 48;
/**
 * The sessions' opacity along the way: they stay faint while the blur's front crosses the page (so their rows never lie
 * over text still sharp), come into reading as it is whole (`sweepBy`), and the last of it is a soft tail.
 */
const fadeAt = [0, 0.55, 0.85, 1];
const fadeTo = [0, 0.1, 0.75, 1];


/** What a view spreads to open the drawer with a swipe: the conversation's page content. */
export type DrawerSwipe = EdgeSwipe;

export function SessionsDrawer(props: {
  /** The sessions: one view, whichever room it is in (`DrawerLayers`). */
  drawer: JSX.Element;
  /** The page, given the swipe that opens the drawer from it. */
  children: (swipe: DrawerSwipe) => JSX.Element;
}) {
  // Open, and nothing over it takes Back first: Back, Escape and a swipe shut it.
  const closable = () => drawerOpen() && stacked() && atHome();
  const edge = createEdgePage({
    extent: () => distance,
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
  });

  effect(() => {
    if (closable()) cleanup(keymap.bind("escape", escapeDrawer, { when: "always" }));
  });

  // The conversation's page alone opens it, from a hand on the glass.
  const opener = edge.swipe(true, () => stacked() && atHome());
  return (
    // The sidebar is first in the row, so side by side it lies beside the page; stacked, the layers lie over it (`z-*`).
    <View class="flex-1 flex-row">
      <DrawerLayers edge={edge} drawer={props.drawer} />
      <If when={!stacked() && atShell()}>
        <SidebarEdge />
      </If>
      {props.children(opener)}
    </View>
  );
}

/** Whether the sidebar is beside the page: side by side, shown, and the page on top is the session's (Settings' pages,
 * where the OS opens no window for them, go over the whole window). */
const beside = () => sidebarDocked() && atShell();

/** The docked sidebar's edge: the handle that sizes it, or opens it while it is shut. */
function SidebarEdge() {
  let drag: ReturnType<typeof dragSidebar> | undefined;
  return <ResizeHandle label="Resize the sidebar" width={sidebarDocked() ? gap() / 2 : gap()} top={headerHeight()} onStart={() => (drag = dragSidebar())} onMove={(dx) => drag?.move(dx)} onEnd={() => drag?.end()} onReset={resetSidebar} onStep={nudgeSidebar} />;
}

/**
 * The layers, bound to the edge page's progress. The blurs are mounted whenever the layout is stacked, and the sessions
 * are out of layout while shut (`display`): a hidden drawer costs nothing on a resize and its list lays out no rows.
 * They come into layout as the finger starts (`onPanStart`) or the drawer is asked to open, at nothing but for the
 * finger's slop, so the first frames of a drag are already bound to its progress.
 *
 * The sessions are one view across the line, never built twice (a built view cannot move between parents, and the
 * sidebar is the costliest in the window): stacked it is the layer over the page, side by side the frame beside it, as
 * wide as the sidebar or none, so showing and hiding it is one frame changing (`pressSidebar` glides it) and its content
 * keeps its own width inside, clipped while the frame moves. A terminal's sidebar has no island beside it to set it
 * apart: a divider does.
 */
function DrawerLayers(props: { edge: ReturnType<typeof createEdgePage>; drawer: JSX.Element }) {
  const { out, position: progress, way } = props.edge;
  /**
   * The progress through `at`, its stops of the way (0 shut, 1 open), mapped to `to`. The way starts past the swipe's
   * slop: a drag takes over with the finger already that far (`x` jumps to it), and everything starts from nothing
   * there rather than jumping in with it.
   */
  const along = (at: number[], to: number[]) =>
    progress().interpolate({ inputRange: at.map((a) => edgeSwipe.activeOffsetX + a * (distance - edgeSwipe.activeOffsetX)), outputRange: to, extrapolate: "clamp" });
  const closer = props.edge.swipe(false, stacked);
  const display = () => (out() ? "flex" : "none");
  /** Whether the sessions take part in layout: the drawer is out, or the sidebar is beside the page (or sliding away).
   * Side by side the slot keeps the window's insets the page's content would: the page keeps the left one itself while
   * the sidebar is not beside it. */
  const shown = () => (stacked() ? out() : sidebarLaidOut() && atShell());
  const radius = () => heavy * token("blur-bar");
  // Made again only for a new width or direction, not as it opens or the safe area moves (the style reads both).
  const sweep = computed(() => along([0, sweepBy], [0, 1]));
  const opacity = computed(() => along(fadeAt, fadeTo));
  const place = computed(() => progress().interpolate({ inputRange: [0, distance], outputRange: [-way() * slide, 0], extrapolate: "clamp" }));
  return (
    <>
      <If when={stacked()}>
        <ProgressiveBlur testID="page-blur" edge="leading" progress={sweep()} radius={radius()} steps={sweepSteps} tint={tint} class="absolute inset-0 z-10" style={{ display: display() }} />
      </If>
      <View
        testID={stacked() ? "sessions-drawer" : undefined}
        accessibilityLabel="Sidebar"
        accessibilityState={stacked() ? { expanded: drawerOpen() } : undefined}
        accessibilityElementsHidden={stacked() && !drawerOpen()}
        importantForAccessibility={stacked() && !drawerOpen() ? "no-hide-descendants" : "yes"}
        // A finger's or a pen's swipe closes it; a mouse's drag in it selects or scrolls, as on the page (Input axis).
        {...closer}
        class={stacked() ? "absolute inset-0 z-20" : "shrink-0"}
        style={
          stacked()
            ? {
                display: display(),
                translate: [place(), 0],
                opacity: opacity(),
                pointerEvents: drawerOpen() ? "auto" : "none",
                paddingTop: safeArea().top,
                paddingBottom: safeArea().bottom,
                paddingLeft: safeArea().left,
                paddingRight: safeArea().right,
              }
            : { paddingTop: safeArea().top, paddingLeft: beside() ? safeArea().left : 0 }
        }
      >
        <View
          class={`flex-1 ${stacked() ? "" : `overflow-hidden ${beside() ? "terminal:border-r terminal:border-sidebar-border" : ""}`}`}
          style={stacked() ? undefined : { width: beside() ? sidebarWidth() : 0 }}
        >
          <View class={`flex-1 ${stacked() || shown() ? "" : "hidden"}`} style={stacked() ? undefined : { width: sidebarWidth() }}>
            {/* Out of layout, its rows' times wait: they read the time afresh as it comes out or slides in. */}
            <TimesShown.Provider value={shown}>{props.drawer}</TimesShown.Provider>
          </View>
        </View>
      </View>
    </>
  );
}
