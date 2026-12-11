// Fades without seams. A gradient whose alpha runs in a straight line from one stop to the next starts and ends with a
// crease the eye reads as a line (a Mach band), and a low-alpha one over a dark page shows rings where it ends. Every fade
// in Koi (the band behind the docked composer, the conversation's backdrop, a mask over a blur) takes its stops from
// here: eased in and out (smoothstep), in enough steps that no segment shows its ends.

/** Segments in an eased fade: past eight the curve between two stops is too short to see as straight. */
const steps = 8;

/** Stops for `color` (`#rrggbb`, its own alpha ignored) going from `from` to `to` alpha (0 to 1) between `start` and `end`
 * percent of the way, eased in and out: a gradient's stop list (`linear-gradient(to bottom, ${eased(...)})`). */
export function eased(color: string, from: number, to: number, start = 0, end = 100): string {
  const hex = color.slice(0, 7);
  return Array.from({ length: steps + 1 }, (_, at) => {
    const t = at / steps;
    const alpha = from + (to - from) * t * t * (3 - 2 * t);
    return `${hex}${Math.round(alpha * 255).toString(16).padStart(2, "0")} ${start + (end - start) * t}%`;
  }).join(", ");
}

/** A side of a box, as a gradient runs toward it (`linear-gradient(to bottom, …)`). */
export type Side = "top" | "bottom" | "left" | "right";

/** A linear gradient toward `side` of `eased` stops: `color` from `from` to `to` alpha between `start` and `end` percent
 * of the way there, and holding each end beyond them. */
export const toward = (side: Side, color: string, from: number, to: number, start = 0, end = 100) =>
  `linear-gradient(to ${side}, ${eased(color, from, to, start, end)})`;
