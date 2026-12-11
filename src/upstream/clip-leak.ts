// nsh-upstream.md, "Linux clip leaks at a fractional scale": a view's `overflow-hidden` with a `maxHeight` lets a few
// device pixels of a taller Text child draw past its edge on Linux at a fractional display scale. Drop once it clips
// exactly.

/** The clip for content padded by `pad` inside a box clipped at `clip`: it ends a padding above the box's own edge, so
 * what leaks past it lands on the box's fill (under a fade there), not on what is below the box. */
export const clipInside = (clip: number | undefined, pad: number) => (clip === undefined ? undefined : clip - pad);
