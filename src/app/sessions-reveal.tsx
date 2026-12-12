// What the session page does as the sessions list is revealed under it, Koi's effect over the platform's own pop: the
// page goes soft and tinted from the leading edge the list comes from, as ChatGPT's page does under its drawer (a blur
// swept in from the leading edge over the whole way, and under it an even one that is there from the first frame, so no
// part of the page is clear once it moves; the blur is the app's bar blur, soft enough that the page still reads as there).
//
// The navigation under it is the platform's (`nav.ts`): the sessions list is the stack's root page and the session is
// pushed on it, so the swipe back is UIKit's interactive pop on iOS and predictive back on Android, driven by the system
// on its own thread. NSH hands the app no progress of that transition (`nsh-upstream.md`, "No transition progress on a
// NavStack"), so the effect cannot follow the finger; it is bound to one animated value, 0 with the session on top and 1
// once the list is, which a spring carries on the UI thread (no JS per frame) from the moment the stack commits the pop,
// whatever made it: the sessions button, Mod+B, Back, or a swipe the system let go of.
//   - Android: the swipe back is predictive back, and the app cannot listen to its steps without the stack giving up
//     its own preview (`BackCallbacks`: an app that follows the gesture moves its own views, and the stack stops), so the
//     page follows the finger natively and the effect plays on the release's pop, over the stack's slide.
//   - iOS: UIKit's interactive pop reports to the app after it ends, so the page goes with the finger, native, and the
//     effect plays only for the pops the app makes (the sessions button, Mod+B), where the page is still there to soften.
// Reduced motion: it lands at once.
import { createAnimatedValue, effect, reduceMotion, signal, token, untracked } from "nsh";
import { blurPath, ProgressiveBlur } from "../ui/progressive-blur";
import { structural } from "../ui/motion";
import { sessionsUp } from "./nav";

/** Whether the page blurs here: without, the tint alone sets the page back. */
const pageBlurs = blurPath(true) !== "tint";
/** The even blur's radius, of the sweep's: the page's weakest, at the trailing edge, once the list has come. */
const floor = 0.4;
/** How far in the list's way the even blur is whole: it comes in over the first tenth. */
const floorBy = 0.1;
/** The page's tint at the list's full progress: thinner over a blur, which already sets the page back. */
const tintAlpha = pageBlurs ? 0.72 : 0.95;

/** The list's reveal: 0 with the session on top, 1 once the list is. */
const progress = createAnimatedValue(0);
/** Whether the layers show: from the reveal's start until the session is on top again. */
const revealing = signal(false);

// One value for every session page the stack makes: the list coming up carries it to 1, the session on top again puts
// it back at nothing (a page pushed over the list starts clear).
effect(() => {
  const up = sessionsUp();
  untracked(() => {
    if (!up) {
      revealing.set(false);
      progress.set(0);
      return;
    }
    revealing.set(true);
    if (reduceMotion()) progress.set(1);
    else void progress.spring(1, structural);
  });
});

/** The layers over the session page: the sweep of blur and tint, and the even blur under it. Hidden, drawing nothing. */
export function SessionReveal() {
  // A bar's blur: soft enough that the page still reads as there, under the list, not frosted away.
  const radius = () => token("blur-bar");
  const soft = () => progress.interpolate({ inputRange: [0, floorBy], outputRange: [0, 1], extrapolate: "clamp" });
  const visibility = () => (revealing() ? "visible" : "hidden");
  return (
    <>
      <ProgressiveBlur testID="page-blur" edge="leading" progress={progress} radius={radius()} tint={{ alpha: tintAlpha, from: 0 }} class="absolute inset-0" style={{ visibility: visibility(), pointerEvents: "none" }} />
      <If when={pageBlurs}>
        <ProgressiveBlur testID="page-soft" progress={soft()} radius={radius() * floor} tint={false} class="absolute inset-0" style={{ visibility: visibility(), pointerEvents: "none" }} />
      </If>
    </>
  );
}
