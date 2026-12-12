// Koi's one blur that varies across a view: full at one edge, falling off to clear at the other, with the ground under it
// tinting in toward that edge so what passes under it fades away rather than ending at a line. Every such blur uses it:
// the band behind the docked composer (still), the page under the stacked layout's sessions drawer and the conversation
// under the phone's panels page (swept in by their gestures), and the drawer's content coming into focus (uniform).
//
// Still, the band blurs from clear at its far end to full at its edge. Swept (`progress`, an animated value 0 to 1),
// the same profile comes in from the edge as the value grows: a band of full blur trailed by its falloff, moved across
// on the UI thread (a translation, or a shader's uniform, bound to the value: no JS per frame), so the blur leads at the
// edge and reaches further as the gesture goes, and covers the view whole and evenly at 1. `leading` and `trailing`
// are the layout's, so a right-to-left layout mirrors them. Under reduced motion nothing sweeps: the blur fades in
// place, whole.
//
// How each platform draws it, and what it pays:
// - Where a backdrop blur takes a mask (Apple's, Android 12's, the web's): three backdrop blurs, each twice the last,
//   masked in one after another along the falloff, and one gradient view of the tint. Swept, they sit in one view
//   longer than the box by the falloff (clipped to it) whose translation is bound to the value. Four views; the GPU
//   blurs three layers of the box as the backdrop changes.
// - Windows (whose backdrop blur takes no mask), Linux and Android before 12 (no backdrop blur): one shader, whose
//   strength the value moves as a uniform, and the tint's view. Where the strength is nothing it samples nothing; where
//   it blurs, 121 taps of the backdrop per pixel, as the material's shader.
// - Where neither draws (a terminal's cells, no GPU, an overlay on Windows, whose popup window has no backdrop to read:
//   longbridge/nsh#5557): the tint alone, the same gradient.
// - Uniform (no `edge`): one backdrop blur, or one shader, and the tint, their opacity bound to the value.
import { computed, reduceMotion, Shader, shadersAvailable, signal, token, View, type AnimatedNode, type Tokens, type ViewStyle } from "nsh";
import { blurs, masksBlur, overlaysBlur } from "../lib/traits";
import { toward, type Side } from "./gradient";
import { blurFilter, floats, shaderBlurs } from "./material";
import { blurBackdrop } from "./shader-blur";
import { rightToLeft } from "./space";

export { blurs, floats } from "./material";

/** The edge a blur is strongest at: a side of the box, `leading` and `trailing` the layout's. */
export type BlurEdge = "top" | "bottom" | "leading" | "trailing";

/** The ground a blur tints toward at its edge: `color` a theme token (the surface it lies on: the page's `background`
 * wherever a band lies today; over the window's own material, Mica or macOS's sidebar, no fill matches it, so pass
 * `false` there), `alpha` its alpha at the edge (1 opaque), `from` where it starts, a share of the falloff from its far
 * end (0 at once). */
export interface BlurTint {
  color?: keyof Tokens;
  alpha?: number;
  from?: number;
}

/** How this platform draws a blur that varies across a view: masked backdrop blurs, one shader, or the tint alone. A
 * shader is read once, as `shaderBlurs` is: without a GPU the shader draws nothing and the tint over it still shows. */
export type BlurPath = "masked" | "shader" | "tint";
const directional: BlurPath = !floats ? "tint" : masksBlur ? "masked" : blurs || shadersAvailable() ? "shader" : "tint";
/** A uniform blur needs no mask: any backdrop blur draws it, Windows' too. */
const uniform: BlurPath = blurs ? "masked" : shaderBlurs ? "shader" : "tint";

/** The path for a blur `swept` along an edge or not, in an `overlay` or not. Anchored overlays on Windows are popup
 * windows with nothing behind them to read (longbridge/nsh#5557), and Linux's and older Android's are unverified: an
 * overlay blurs only where `overlaysBlur` holds. */
export function blurPath(hasEdge: boolean, overlay = false): BlurPath {
  if (overlay && !overlaysBlur) return "tint";
  return hasEdge ? directional : uniform;
}

/** Backdrop blurs in a masked profile: each twice the last. Three, not more: past that the weakest blurs less than a
 * text stroke and is a whole extra blur of the box for nothing. */
const layerCount = 3;
/** The radii, weakest first, as shares of the strongest blur. Where they all lie whole (the edge, the swept band's full
 * part) each blurs what the ones under it already blurred, and Gaussian blurs add as their squares: scaled so the stack
 * there is the radius asked for, not 1.15 times it (the band's edge was blurrier than the composer's bar it meets). */
export const layerShares = (() => {
  const raw = Array.from({ length: layerCount }, (_, at) => 2 ** (at - (layerCount - 1)));
  const total = Math.sqrt(raw.reduce((sum, share) => sum + share * share, 0));
  return raw.map((share) => share / total);
})();

/** The falloff of a swept blur, of the box's length along its axis: the band of it trailing the full blur. */
export const sweepFalloff = 0.6;

/** What a directional blur draws, from its props alone: the length of its band in the box's (1 still; longer swept, by
 * the falloff), the masks of its layers and its tint's gradient, each over the band's length toward `side`. */
/** The radii of `count` blurs that, stacked, grow evenly: the first k + 1 of them blur as much as one blur of
 * (k + 1) / count of the radius (Gaussian radii add as their squares). Each adds little to the ones under it, so the
 * edge where one comes in over the others shows no glow. */
export const rungShares = (count: number) => Array.from({ length: count }, (_, rung) => Math.sqrt(2 * rung + 1) / count);

export function blurPlan(options: { side: Side; radius: number; swept: boolean; falloff?: number; rungs?: number; tint?: { color: string; alpha: number; from: number } }) {
  const falloff = options.swept ? (options.falloff ?? sweepFalloff) : 1;
  // Swept, the band is the box's length of full blur behind its falloff, so at 1 the box lies wholly in the full part.
  const length = options.swept ? 1 + falloff : 1;
  // The percent of the band, from its far end, that the falloff takes; the full part is the rest.
  const ramp = (falloff / length) * 100;
  const shares = options.rungs ? rungShares(options.rungs) : layerShares;
  const layers = shares.map((share, at) => ({
    radius: share * options.radius,
    // Each comes in over its share of the falloff and stays whole toward the edge.
    mask: toward(options.side, "#000000", 0, 1, (at / shares.length) * ramp, ((at + 1) / shares.length) * ramp),
  }));
  const tint = options.tint && toward(options.side, options.tint.color, 0, options.tint.alpha, options.tint.from * ramp, ramp);
  return { length, falloff, ramp, layers, tint };
}

/** The physical side of an edge in this layout. */
const sideOf = (edge: BlurEdge, rtl: boolean): Side => (edge === "leading" ? (rtl ? "right" : "left") : edge === "trailing" ? (rtl ? "left" : "right") : edge);
const vertical = (side: Side) => side === "top" || side === "bottom";
/** Which way out of the box the edge lies along its axis: a band shut beyond it sits this way. */
const outward = (side: Side) => (side === "bottom" || side === "right" ? 1 : -1);

/**
 * The shader of a blur that varies across its box: full at the edge (`edge`, the edge's direction in the box: (0, 1)
 * its bottom; (0, 0) none, the box evenly), for `full` of the box's length, then falling off to clear over `falloff`,
 * the whole profile swept in from beyond the edge as `progress` goes from 0 to 1; its strength scaled by `level`.
 * Where the strength is nothing it samples nothing: the clear part of a band, a sweep before it comes, cost no taps.
 */
export const progressiveShader = `${blurBackdrop}
struct Uniforms { edge: vec2f, full: f32, falloff: f32, progress: f32, level: f32, radius: f32 }

fn shade(uv: vec2f) -> vec4f {
  // How far from the edge, 0 at it and 1 at the far side.
  let away = 0.5 - dot(uv - vec2f(0.5), uniforms.edge);
  let span = uniforms.full + uniforms.falloff;
  let along = away + span * (1.0 - clamp(uniforms.progress, 0.0, 1.0));
  let strength = (1.0 - smoothstep(uniforms.full, span, along)) * clamp(uniforms.level, 0.0, 1.0);
  if (strength < 0.004) {
    return vec4f(0.0);
  }
  return vec4f(blur_backdrop(uv, strength * uniforms.radius).rgb, strength);
}`;

const edgeVector: Record<Side, [number, number]> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

/** A layer that draws nothing a screen reader or a finger should find. */
const still = { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;

export function ProgressiveBlur(props: {
  /** The edge it is strongest at, the tint whole there; none: the box evenly. */
  edge?: BlurEdge;
  /** The strongest blur, in points: a bar's material's (`blur-bar`) by default. */
  radius?: number;
  /** How far it has come in, bound (0 none, 1 whole): swept in from `edge`, or faded in evenly without one. Unset: a
   * still band, from clear at its far end to full at its edge. */
  progress?: AnimatedNode;
  /** How strong a still band is, bound (0 none, 1 whole): its blur and tint scale together on the UI thread, as a
   * scroll edge's does with the scroll offset. Unset: whole. */
  strength?: AnimatedNode;
  /** A swept blur's falloff, of the box's length (`sweepFalloff`). */
  falloff?: number;
  /** How many backdrop blurs draw it where masks do, each adding evenly to the ones under it (`rungShares`): a band's
   * come in one after another along its falloff, an even blur's one after another along its `progress`. Never a whole
   * blur faded or masked in over the sharp view, whose half-faded copy reads as a glow around text (a blur's radius
   * itself cannot animate). Unset: a band's three doubling blurs, an even blur's one. */
  rungs?: number;
  /** The ground it tints toward (the page's `background`, whole at the edge from two fifths of the way, by default);
   * `false` none. */
  tint?: BlurTint | false;
  /** It lies in an `Overlay`: it blurs only where overlays read a backdrop. */
  overlay?: boolean;
  class?: string;
  style?: ViewStyle;
  testID?: string;
}) {
  const radius = () => props.radius ?? token("blur-bar");
  const tint = () => (props.tint === false ? undefined : { color: String(token(props.tint?.color ?? "background")), alpha: props.tint?.alpha ?? 1, from: props.tint?.from ?? 0.4 });
  // Under reduced motion a swept blur fades in place instead.
  const swept = () => !!props.edge && !!props.progress && !reduceMotion();
  const even = () => !props.edge || (!!props.progress && reduceMotion());
  const path = () => blurPath(!even(), props.overlay);
  const side = () => sideOf(props.edge ?? "bottom", rightToLeft());
  const plan = computed(() => blurPlan({ side: side(), radius: radius(), swept: swept(), falloff: props.falloff, rungs: props.rungs, tint: tint() }));
  const level = () => (even() ? props.progress : props.strength);
  // An even blur's rungs: stacked whole, the first k + 1 blur as much as one blur of (k + 1) / count of the radius
  // (Gaussian radii add as their squares), so the strength grows evenly with the progress.
  const rungs = computed(() => {
    const count = props.rungs ?? 1;
    const at = level();
    return Array.from({ length: count }, (_, rung) => ({
      radius: radius() * rungShares(count)[rung],
      opacity: at ? (count === 1 ? at : at.interpolate({ inputRange: [rung / count, (rung + 1) / count], outputRange: [0, 1], extrapolate: "clamp" })) : 1,
    }));
  });

  // The box's length along the edge's axis, for the swept band's translation (a binding of points, not a percent).
  const size = signal(0);
  // The band beyond the edge at 0 (shut out of the box) and over it at 1, made again only for a new size or side.
  const shift = computed(() => {
    const at = outward(side()) * plan().length * size();
    return props.progress?.interpolate({ inputRange: [0, 1], outputRange: [at, 0], extrapolate: "clamp" });
  });
  const band = (): ViewStyle => {
    if (!swept()) return { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 };
    const length = `${plan().length * 100}%` as const;
    const s = side();
    // Unmeasured, the band would lie over the box at full strength, whatever the value: it waits for its size.
    const shown = size() > 0 ? 1 : 0;
    return vertical(s)
      ? { position: "absolute", left: 0, right: 0, [s]: 0, height: length, translate: [0, shift() ?? 0], opacity: shown }
      : { position: "absolute", top: 0, bottom: 0, [s]: 0, width: length, translate: [shift() ?? 0, 0], opacity: shown };
  };

  return (
    <View
      {...still}
      testID={props.testID}
      class={`pointer-events-none overflow-hidden ${props.class ?? ""}`}
      style={props.style}
      onLayout={({ bounds }) => size.set(vertical(side()) ? bounds.size.height : bounds.size.width)}
    >
      <If when={path() === "shader"}>
        <Shader
          {...still}
          class="absolute inset-0"
          source={progressiveShader}
          uniforms={{
            edge: even() ? [0, 0] : edgeVector[side()],
            // A still band falls off over all of it; a swept one is the box's length of full blur behind its falloff;
            // an even one is full throughout.
            full: even() ? 2 : swept() ? 1 : 0,
            falloff: plan().falloff,
            progress: swept() ? (props.progress ?? 1) : 1,
            level: level() ?? 1,
            radius: radius(),
          }}
        />
      </If>
      <If when={even()} else={
        <View {...still} style={band()}>
          <If when={path() === "masked"}>
            <Each of={plan().layers}>
              {(layer) => <View {...still} class="absolute inset-0" style={{ backdropFilter: blurFilter(layer().radius), maskImage: layer().mask, opacity: level() }} />}
            </Each>
          </If>
          <If when={plan().tint}>{(gradient) => <View {...still} class="absolute inset-0" style={{ backgroundImage: gradient(), opacity: level() }} />}</If>
        </View>
      }>
        <If when={path() === "masked"}>
          <Each of={rungs()}>
            {(rung) => <View {...still} class="absolute inset-0" style={{ backdropFilter: blurFilter(rung().radius), opacity: rung().opacity }} />}
          </Each>
        </If>
        <If when={tint()}>
          {(ground) => <View {...still} class="absolute inset-0" style={{ backgroundColor: ground().color, opacity: level()?.mul(ground().alpha) ?? ground().alpha }} />}
        </If>
      </If>
    </View>
  );
}
