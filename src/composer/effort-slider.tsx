// The effort slider: a reasoning effort (or a harness's own level, `NativeChoice`) as a slider of named stops, whose
// fill says how hard the model will think. The fill is the theme's primary with a texture of its own, drawn by a shader
// under the thumb: at the lowest stop a still, light wash with a fine grain; each stop up it deepens, and the texture (a
// soft noise drifting along the fill, with thin bright veins where it folds, as light caustics in water, and a broad
// sheen passing over it) grows finer, quicker, brighter and higher in contrast, so the highest stop is the most alive
// and the whole scale reads as one progression. Each stop is a crisp detent (`feedback.detentChanged`), and its name
// sits at the end of its own line, so a longer one moves nothing else.
//
// The fill starts with the track's own rounded end (the track clips it) and ends at the thumb's centre, under the
// thumb, which is as tall as the track: no gap or seam shows around the thumb, and the empty track after it is plain.
// Nothing in it changes hard: the noise is eased between its cells and the sheen is a cosine, so no band has an edge,
// and a change of stop blends the depth, speed, contrast and brightness on the UI thread (an animated value the shader
// reads as a uniform), never a JS frame loop; between two stops it crossfades their two textures, each drifting at its
// own constant speed, so the pattern never lurches. The shader's clock stands still while Koi is in the background,
// and under reduced motion the texture holds still and the sheen fades out, the depth alone saying the level. Where no
// shader draws (no GPU), the slider's own range and a cap show the depth; a terminal draws its own slider.
import { createAnimatedValue, effect, lifecycle, reduceMotion, Shader, shadersAvailable, signal, Text, token, untracked, View } from "nsh";
import { Slider } from "nsh/base";
import { cells } from "../lib/traits";
import { feedback } from "../ui/feedback";
import { durations, paced } from "../ui/motion";
import { focusRing } from "../ui/states";

export type EffortStop<Id extends string> = { id: Id; label: string };

export type EffortSliderProps<Id extends string> = {
  /** What the slider sets ("Reasoning effort", a harness's own name for it). */
  name: string;
  value: Id;
  /** From the least effort to the most. */
  stops: readonly EffortStop<Id>[];
  onChange: (value: Id) => void;
};

/**
 * The fill, over the track (the view clips it to the track's rounded ends). `level` is the stop as a
 * continuous number (0..`top`), `fill` the thumb's place along the rail (0..1), `moving` 1 with motion and 0 under
 * reduced motion. The thumb's centre is `pad` in from each end of the track, as the slider's `px-4` places it.
 */
const fillShader = `
struct Uniforms { ink: vec4f, level: f32, fill: f32, top: f32, moving: f32 }

const tau = 6.2831853;
const pad = 16.0;

// Integer hashing, so cells far along the clock hash as well as near ones.
fn hash(cell: vec2f) -> f32 {
  let u = bitcast<vec2u>(vec2i(cell));
  var x = u.x * 1664525u + u.y * 1013904223u;
  x ^= x >> 16u;
  x *= 2246822519u;
  x ^= x >> 13u;
  x *= 3266489917u;
  x ^= x >> 16u;
  return f32(x) / 4294967295.0;
}

// Value noise, eased between its cells: smooth, with no edge anywhere.
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x);
  let b = mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}

fn fbm(p: vec2f) -> f32 {
  return noise(p) * 0.55 + noise(p * 2.03 + 17.0) * 0.3 + noise(p * 4.01 + 41.0) * 0.15;
}

// Stop k's texture, as light over the ink (0 none): the fill's own noise drifting along it, with thin bright veins where
// it folds, as light caustics in water; finer, faster, more folded and brighter as effort rises, and a soft sheen
// moving over it. Under reduced motion only the sheen goes; the clock stands still and the rest stays as it is.
fn texture(k: f32, p: vec2f, t: f32) -> f32 {
  let e = clamp(k / max(uniforms.top, 1.0), 0.0, 1.0);
  let scale = mix(22.0, 10.0, e);
  let speed = mix(3.0, 20.0, e);
  var q = (p - vec2f(t * speed, t * speed * 0.15)) / scale;
  q += (vec2f(noise(q * 0.5 + 3.0), noise(q * 0.5 + 9.0)) - 0.5) * mix(0.4, 1.0, e);
  let n = fbm(q);
  let veins = pow(1.0 - abs(2.0 * n - 1.0), mix(3.0, 6.0, e)) * mix(0.06, 0.22, e);
  let body = (n - 0.5) * 0.08;
  let sheenSpeed = mix(10.0, 44.0, e);
  let wave = mix(240.0, 130.0, e);
  let sheen = pow(0.5 + 0.5 * cos(tau * (p.x + 0.4 * p.y - t * sheenSpeed) / wave), 3.0) * mix(0.0, 0.2, e);
  return veins + body + sheen * uniforms.moving;
}

fn shade(uv: vec2f) -> vec4f {
  let size = nsh.size;
  let p = uv * size;
  let center = pad + clamp(uniforms.fill, 0.0, 1.0) * (size.x - 2.0 * pad);
  // Up to the thumb's centre and no further: the thumb, as tall as the track, covers the fill's end, so the fill reads
  // as ending in it and the empty track after it shows nothing.
  let reach = 1.0 - smoothstep(center - 0.5 / nsh.scale, center + 0.5 / nsh.scale, p.x);
  let e = clamp(uniforms.level / max(uniforms.top, 1.0), 0.0, 1.0);
  // Deeper with effort, and deepening from the fill's start toward the thumb.
  let depth = mix(0.26, 1.0, e) * mix(0.75, 1.0, smoothstep(0.0, max(center, 1.0), p.x));
  // Between two stops, both stops' textures, crossfaded: each keeps its own speed, so nothing jumps.
  let below = floor(uniforms.level);
  let t = nsh.time;
  let light = mix(texture(below, p, t), texture(below + 1.0, p, t), smoothstep(0.0, 1.0, uniforms.level - below));
  // A fine grain at the device's pixels, the same at every stop, so the fill reads as a material rather than paint.
  let grain = (hash(floor(p * nsh.scale)) - 0.5) * 0.05;
  let ink = uniforms.ink.rgb;
  let lit = ink + (vec3f(1.0) - ink) * max(light + grain, 0.0) + ink * min(light + grain, 0.0);
  return vec4f(lit, depth * reach);
}`;

export function EffortSlider<Id extends string>(props: EffortSliderProps<Id>) {
  // The stop under the finger while a drag moves, before it is chosen.
  const drag = signal<number>();
  effect(() => {
    props.value;
    props.stops;
    drag.set(undefined);
  });
  const top = () => props.stops.length - 1;
  const index = () => drag() ?? Math.max(0, props.stops.findIndex(({ id }) => id === props.value));
  const label = () => props.stops[index()]?.label;
  const atTop = () => top() > 0 && index() === top();
  const along = (at: number) => (top() > 0 ? at / top() : 0);

  // What the shader reads, on the UI thread: the fill's end goes where the thumb goes; the treatment blends over a
  // shape change's time, eased at both ends.
  const fill = createAnimatedValue(untracked(() => along(index())));
  const level = createAnimatedValue(untracked(index));
  const moving = createAnimatedValue(untracked(reduceMotion) ? 0 : 1);
  effect(() => {
    const at = index();
    untracked(() => {
      // The thumb moves to a stop at once, so the fill's end does too, staying under it.
      fill.set(along(at));
      void level.timing(at, { duration: durations.morph, easing: "easeInOut" });
    });
  });
  effect(() => {
    const still = reduceMotion();
    untracked(() => void moving.timing(still ? 0 : 1, { duration: durations.state, easing: "easeInOut" }));
  });
  const shaded = () => !cells && shadersAvailable();

  /** Without a shader: the primary, a quarter at the lowest stop and whole at the top. Read in a binding. */
  const depth = () => {
    const ink = token("primary").slice(0, 7);
    return fill.interpolate({ inputRange: [0, 1], outputRange: [`${ink}40`, ink] });
  };

  const move = (to: number) => {
    if (to === index()) return;
    drag.set(to);
    feedback.detentChanged();
  };
  const end = (to: number) => {
    move(to);
    const stop = props.stops[to];
    if (stop && stop.id !== props.value) props.onChange(stop.id);
  };

  return (
    <View class="w-full max-w-64">
      <View class="flex-row items-center justify-between gap-x-2">
        <Text class="line-clamp-1 shrink text-sm font-medium text-foreground">{props.name}</Text>
        <Text class={`shrink-0 text-sm transition-colors ${paced.quick} motion-reduce:transition-none ${atTop() ? "text-foreground" : "text-muted-foreground"}`}>{label()}</Text>
      </View>
      <View class="relative">
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" class="pointer-events-none absolute inset-0 justify-center">
          <View class="h-8 flex-row overflow-hidden rounded-full bg-input">
            <If
              when={shaded()}
              else={
                // The range starts at the thumb's lowest place, inset from the track's rounded end: this fills the inset.
                <View class="h-full w-4" style={{ backgroundColor: depth() }} />
              }
            >
              <Shader
                source={fillShader}
                uniforms={{ ink: token("primary"), level, fill, top: top(), moving }}
                paused={lifecycle() === "background" || reduceMotion()}
                class="absolute inset-0"
              />
            </If>
          </View>
        </View>
        <Slider
          testID="model-effort"
          accessibilityLabel={`${props.name}: ${label()}`}
          min={0}
          max={top()}
          step={1}
          value={index()}
          onChange={({ value }) => typeof value === "number" && move(value)}
          onChangeEnd={({ value }) => typeof value === "number" && end(value)}
          trackClass="h-(--target) min-h-10 justify-center px-4"
          indicatorClass="h-8"
          rangeClass="h-full"
          rangeStyle={shaded() ? undefined : { backgroundColor: depth() }}
          thumbClass={`size-8 rounded-full bg-white shadow-sm data-dragging:shadow-md ${focusRing}`}
        />
      </View>
    </View>
  );
}
