// The transcript's top edge: a short band under the pane's header that shows only while lines are scrolled under it, so
// the reader knows there is more above, and is gone at the very top. Its strength is the list's scroll offset
// (`scrollValue`, an animated value the list feeds) turned into 0..1 by an interpolation: bound on the UI thread, no JS
// per frame, and it settles to nothing on its own as the offset reaches 0. The transcript's ground is always opaque
// (the pane's `background`, the island's or the flush pane's), so there is no window material to match:
// - Where a backdrop blur draws (`blurs`): a short `ProgressiveBlur`, full at the edge, with the page's `background`
//   eased in at the edge so lines go soft and then fade into the ground.
// - Elsewhere (Linux, Android before 12): the same fade alone, no blur, a gradient of the page's `background`.
// - With the gradient background (Appearance): the ground is the page's color under a radial wash of the accent, which
//   no flat fill matches (a fill hid the wash at the top, a band of another tone). A blur takes no tint there, and
//   where none draws the edge is skipped.
// The header above is in the flow, never over the list, and blurs nothing: this is the only layer over the lines.
import { token, View, type AnimatedValue } from "nsh";
import { toward } from "../ui/gradient";
import { blurs, floats, ProgressiveBlur } from "../ui/progressive-blur";
import { conversationBackground } from "../theme/preferences";

/** The band's height in points: short, so it hints rather than veils. */
export const edgeHeight = 28;
/** Points of scroll over which the edge comes to full strength: it is whole by the time a line is under it. */
export const edgeRamp = 24;
/** The ground's alpha at the very edge: a line there is nearly gone, but never a solid bar. */
const groundAlpha = 0.85;

/** The edge's strength for a scroll offset, bound: 0 at the very top (and over-scroll), 1 from `edgeRamp` on. */
export const edgeStrength = (offset: AnimatedValue) => offset.interpolate({ inputRange: [0, edgeRamp], outputRange: [0, 1], extrapolate: "clamp" });

export function TopEdge(props: { offset: AnimatedValue }) {
  const strength = () => edgeStrength(props.offset);
  const flat = () => conversationBackground() === undefined;
  const place = "absolute inset-x-0 top-0 pointer-events-none";
  return (
    <If when={floats && (blurs || flat())}>
      <If
        when={blurs}
        else={
          <View
            testID="top-edge"
            accessibilityElementsHidden
            class={place}
            style={{ height: edgeHeight, backgroundImage: toward("bottom", String(token("background")), groundAlpha, 0), opacity: strength() }}
          />
        }
      >
        <ProgressiveBlur
          testID="top-edge"
          edge="top"
          strength={strength()}
          radius={token("blur-bar") * 0.5}
          tint={flat() ? { alpha: groundAlpha, from: 0.3 } : false}
          class={place}
          style={{ height: edgeHeight }}
        />
      </If>
    </If>
  );
}
