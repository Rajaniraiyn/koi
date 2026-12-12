// The blur every shader of ours draws behind itself (a material's, a progressive band's), as one WGSL function each
// shader's source takes in: `blur_backdrop(uv, radius)`, the backdrop at `uv` blurred by `radius` points.
//
// A Gaussian of sigma half the radius, sampled on a disc of taps in a golden-angle spiral (a Vogel disc), turned by a
// different angle at every pixel. A fixed grid of taps, spaced a radius over a few apart, shows as a grid: every pixel
// reads the same few points, so text under it turns into a lattice of copies instead of a blur. Turned per pixel, the
// taps of neighbouring pixels fall between each other's, and what was a lattice averages into a fine grain finer
// than a pixel's worth of noise, the look of a native blur. Taps past the shader's box are clamped to its edge.

/** The taps per pixel: enough that the grain left of a whole radius stays under what the eye reads on text. */
const taps = 64;

export const blurBackdrop = `
fn blur_turn(pixel: vec2f) -> f32 {
  // Interleaved gradient noise: neighbouring pixels get angles far apart, with no pattern the eye picks up.
  return 6.2831853 * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

fn blur_backdrop(uv: vec2f, radius: f32) -> vec4f {
  if (radius < 0.25) {
    return sample_backdrop(uv);
  }
  let turn = blur_turn(uv * nsh.size * nsh.scale);
  let sigma = radius * 0.5;
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var i = 0; i < ${taps}; i++) {
    let share = (f32(i) + 0.5) / ${taps}.0;
    let away = radius * 1.5 * sqrt(share);
    let angle = f32(i) * 2.3999632 + turn;
    let at = vec2f(cos(angle), sin(angle)) * away;
    let w = exp(-(away * away) / (2.0 * sigma * sigma));
    sum += sample_backdrop(clamp(uv + at / nsh.size, vec2f(0.0), vec2f(1.0))) * w;
    weight += w;
  }
  return sum / weight;
}`;
