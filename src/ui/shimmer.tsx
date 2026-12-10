// A live label's shimmer: a band of the foreground's ink sweeping across text that names work in progress ("Working
// for 12s", a running tool's title), so the line reads as alive without a spinner of its own (nsh's guides, "Shaders for
// what is live"). It is a shader effect over the text as drawn: the GPU brightens the band on the UI thread, frame by
// frame on its own clock; no JS runs per frame and the text is set once, as it is without it. The band only ever moves
// the ink toward the foreground, so the text never reads fainter than its own color, and screen readers read the text.
//
// It shows only where it is cheap and wanted: a platform that draws shaders (`shadersAvailable`: not a terminal's
// cells, nor a machine without a GPU) and draws the text it reads sharp, motion not reduced, and at most `most` labels
// at once (a turn running many tools in parallel shimmers its first ones and lists the others plainly). Elsewhere the
// label is its plain text. OS axis: Linux's GTK host renders the picture of the children a shader effect reads with
// softer glyphs than the window's own (`render_texture` of a scaled snapshot), so there the label stays plain text
// rather than lose its crispness to a highlight.
import { cleanup, computed, effect, reduceMotion, ShaderEffect, shadersAvailable, signal, token } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { os } from "../lib/traits";
import { shimmer } from "./motion";

/** The OS draws a shader effect's text as sharp as its own. */
const sharp = os !== "linux";

/** Labels that may shimmer at once. */
const most = 3;

/** The pace (`motion.ts`), in the shader's seconds. */
const sweep = shimmer.sweep / 1000;
const period = shimmer.period / 1000;

const source = `
struct Uniforms { glint: vec4f, sweep: f32, period: f32 }

fn shade(uv: vec2f) -> vec4f {
  let ink = sample_content(uv);
  // The band is as wide as the line is tall, twice over, and runs from wholly before the text to wholly past it.
  let band = nsh.size.y * 2.0;
  let along = clamp(fract(nsh.time / uniforms.period) * uniforms.period / uniforms.sweep, 0.0, 1.0);
  let center = mix(-band, nsh.size.x + band, along);
  let off = (uv.x * nsh.size.x - center) / band;
  let glow = exp(-off * off * 4.0) * uniforms.glint.a;
  return vec4f(mix(ink.rgb, uniforms.glint.rgb, glow), ink.a);
}`;

/** The labels shimmering now, oldest first. */
const shimmering = signal<readonly object[]>([]);
/** The first `most` of them, the ones that shimmer: a new list only when they change, so the others coming and going
 * reruns no label. */
const leading = computed(() => shimmering().slice(0, most), { equals: (was, now) => was.length === now.length && was.every((each, at) => each === now[at]) });

/** `children` (a label's text) shimmer while `live` holds, under the limits above. `class` lays the wrapper out as the
 * text would be (a `min-w-0 shrink` in a row). */
export function Shimmer(props: { live: boolean; class?: string; children: JSX.Element }) {
  const self = {};
  const live = computed(() => sharp && props.live && shadersAvailable() && !reduceMotion());
  // Counted while live, so the first `most` of them shimmer.
  effect(() => {
    if (!live()) return;
    shimmering.update((all) => [...all, self]);
    cleanup(() => shimmering.update((all) => all.filter((each) => each !== self)));
  });
  const shown = () => live() && leading().includes(self);
  return (
    <If when={shown()} else={props.children}>
      <ShaderEffect source={source} uniforms={{ glint: glint(), sweep, period }} class={props.class}>
        {props.children}
      </ShaderEffect>
    </If>
  );
}

/** The foreground at a little over half strength: the band's ink, a highlight rather than a flash. */
const glint = () => `${token("foreground").slice(0, 7)}99`;
