// The ground under a floating bar (the composer): what scrolls behind it fades
// into a blur and then into the page's background as it goes lower, so the
// content bleeds away under the bar rather than stopping at an edge.
// - macOS, iOS, Android 12+ and the web: the system's backdrop blur (iOS's
//   material), masked by a gradient (`maskImage`) so it fades in from nothing.
// - Windows draws no mask and Linux no backdrop blur: the background's color
//   fades in alone. (A shader reading `sample_backdrop` can blur there, but its
//   picture of what is behind trails a scroll by a frame or more, which shows
//   as ghosts of rows that moved on.)
// A terminal floats nothing (`floats`): the bar sits below the content there.
import { platform, token, View } from "nsh";

/** Whether a bar floats over the content here, which scrolls on under it: everywhere but a terminal's cells. */
export const floats = platform.idiom !== "terminal";

/** Where a floating bar can blur what is behind it (`backdropFilter`): everywhere it floats but Linux. */
export const blurs = floats && platform.os !== "linux";

/** Where the system blurs behind a view through a gradient mask. */
const masksBlur = platform.os !== "windows" && platform.os !== "linux";

/** The background's color, from transparent at the top to opaque at `to` of the way down. */
const fade = (to: string) => {
  const color = token("background");
  return `linear-gradient(to bottom, ${color.slice(0, 7)}00 0%, ${color} ${to})`;
};

/** Fills its box (place it with `class`); takes no touches. */
export const ProgressiveBlur = (props: { class?: string }) => (
  <View
    class={`pointer-events-none ${props.class ?? ""}`}
    ios={{ backdropMaterial: "regular" }}
    style={
      masksBlur
        ? { backdropFilter: `blur(${token("blur-bar")}px)`, maskImage: "linear-gradient(to bottom, transparent, black 45%)", backgroundImage: fade("90%") }
        : { backgroundImage: fade("70%") }
    }
  />
);
