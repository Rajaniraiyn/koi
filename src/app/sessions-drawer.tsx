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
// - the conversation's blur: one radius at each point (`pageShader`; masked `ProgressiveBlur`s where it is not drawn), swept in from the leading edge across `sweepBy` of the way, so it is
//   strongest there early and even and whole at the end, and under it an even blur that is in early, so no part of the
//   page is clear for long. `lean` is how far the blur leans to the leading edge: the sweep carries all of the radius, the
//   even blur the rest. Both only ever grow with the progress;
// - the sessions' own layer: its opacity along `fadeAt`/`fadeTo` (ChatGPT's curve), and its place, from `slide` points off to nothing.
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
import { cleanup, computed, effect, Keyboard, keymap, safeArea, Shader, token, View } from "nsh";
import { os } from "../lib/traits";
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
/** The blur's radius, in bar blurs: one, ChatGPT's strength (its text goes soft but keeps its shape); the sweep and the
 * even blur under it stack to about 1.2 of it. */
const heavy = 1;
/** Whether the conversation blurs here: without, the tint alone sets it back. */
const pageBlurs = blurPath(true) !== "tint";
/** How far the conversation's blur leans to the leading edge, 0 (even from the first frame) to 1 (only the sweep). */
const lean = 0.3;
/** How far in the way the even blur is whole: it comes in over the first of it. */
const floorBy = 0.08;
/** How far along the way the blur's sweep has crossed the page: early, as the conversation is soft almost at once. */
const sweepBy = 0.2;
/** No darkening where the conversation blurs, as ChatGPT's (its brightness only rises as the sessions come): the blur
 * alone sets it back. Where nothing blurs, the ground's tint is all there is to set it back. */
const tint = pageBlurs ? false : { alpha: 0.95, from: 0 };
/** Backdrop blurs per layer: the sweep's falloff in six steps, the even blur growing over four rungs, fine enough that
 * neither shows its steps as the finger moves. */
const sweepSteps = 6;
const evenSteps = 4;
/** How far the sessions come in from, in points. */
const slide = 48;
/**
 * The sessions' opacity along the way, as ChatGPT's (measured from a 60 fps recording of its drawer): the conversation is
 * soft by the first eighth, nothing reads until about half way, the sessions come into reading between 0.55 and 0.8,
 * and the last of it is a soft tail.
 */
const fadeAt = [0, 0.45, 0.75, 0.95];
const fadeTo = [0, 0.12, 0.7, 1];

/**
 * Where the conversation's blur is one shader whose radius varies point by point, as ChatGPT's is (Haze's progressive
 * blur: a RuntimeShader whose radius is the mask's alpha times the whole radius, read from its APK). The sweep and the
 * even blur are one radius at each point, so the blur grows continuously instead of in the masked layers' steps, at one
 * pass over the page (about 3 ms of GPU on a Galaxy S25). OS axis: Android's backdrop shader is the one verified on a
 * device; elsewhere the masked layers draw it.
 */
const oneShader = os === "android" && pageBlurs;
/** Its shader: `sweep` and `soft` the two bound progresses, the swept part falling off over `falloff` of the page, the
 * radius at each point the two shares added as Gaussians add (as their squares), sampled on an 11 by 11 grid with
 * sigma half the radius, as Haze's is. */
const pageShader = `
struct Uniforms { sweep: f32, soft: f32, radius: f32, lean: f32, falloff: f32, rtl: f32 }

fn shade(uv: vec2f) -> vec4f {
  let away = mix(uv.x, 1.0 - uv.x, uniforms.rtl);
  let front = uniforms.sweep * (1.0 + uniforms.falloff) - uniforms.falloff;
  let swept = 1.0 - smoothstep(front, front + uniforms.falloff, away);
  let even = uniforms.soft * (1.0 - uniforms.lean);
  let r = uniforms.radius * sqrt(swept * swept + even * even);
  if (r < 0.25) {
    return vec4f(0.0);
  }
  let step = r / 5.0 / nsh.size;
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var x = -5; x <= 5; x++) {
    for (var y = -5; y <= 5; y++) {
      let at = vec2f(f32(x), f32(y));
      let w = exp(-dot(at, at) / 12.5);
      sum += sample_backdrop(clamp(uv + at * step, vec2f(0.0), vec2f(1.0))) * w;
      weight += w;
    }
  }
  return vec4f((sum / weight).rgb, clamp(r, 0.0, 1.0));
}`;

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
  const soft = computed(() => along([0, floorBy], [0, 1]));
  const opacity = computed(() => along(fadeAt, fadeTo));
  const place = computed(() => progress().interpolate({ inputRange: [0, distance], outputRange: [-way() * slide, 0], extrapolate: "clamp" }));
  return (
    <>
      <If when={stacked()}>
        <If when={oneShader} else={
          <>
            <ProgressiveBlur testID="page-blur" edge="leading" progress={sweep()} radius={radius()} steps={sweepSteps} tint={tint} class="absolute inset-0 z-10" style={{ display: display() }} />
            <If when={pageBlurs}>
              <ProgressiveBlur testID="page-soft" progress={soft()} radius={radius() * (1 - lean)} steps={evenSteps} tint={false} class="absolute inset-0 z-10" style={{ display: display() }} />
            </If>
          </>
        }>
          <Shader
            testID="page-blur"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            class="pointer-events-none absolute inset-0 z-10"
            style={{ display: display() }}
            source={pageShader}
            uniforms={{ sweep: sweep(), soft: soft(), radius: radius(), lean, falloff: 0.6, rtl: way() < 0 ? 1 : 0 }}
          />
        </If>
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
