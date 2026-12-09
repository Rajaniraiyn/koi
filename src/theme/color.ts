// sRGB colors as `#rrggbb` (an alpha after them, as nsh reports colors, is read past): WCAG 2's contrast, and the
// accent fitted to the surfaces it draws on. Every accent, Koi's and the system's, goes through `fit`, so a system color
// of any lightness (macOS' yellow, a pale portal accent) stays a readable control in both schemes.

type Rgb = [number, number, number];

const rgb = (color: string): Rgb => {
  const channel = (at: number) => parseInt(color.slice(at, at + 2), 16);
  return [channel(1), channel(3), channel(5)];
};
const hex = (channels: Rgb) => `#${channels.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;

/** WCAG 2's relative luminance. */
export function luminance(color: string) {
  const [r, g, b] = rgb(color).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2's contrast ratio, 1 to 21. */
export function contrast(one: string, other: string) {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** `color` moved `amount` (0 to 1) of the way to `toward`. */
const mix = (color: string, toward: string, amount: number) => {
  const [r, g, b] = rgb(color);
  const [tr, tg, tb] = rgb(toward);
  const step = (from: number, to: number) => from + (to - from) * amount;
  return hex([step(r, tr), step(g, tg), step(b, tb)]);
};

/** The UI's least contrast: a control, a mark, a button's medium-weight label. */
const uiContrast = 3;

/** `color` as a control on `surfaces`: as it is where it holds 3:1 on each, else darkened on light surfaces (lightened
 * on dark ones) by the least step that does. */
export function fit(color: string, surfaces: string[]) {
  const own = color.slice(0, 7);
  const toward = surfaces.every((surface) => luminance(surface) > 0.18) ? "#000000" : "#ffffff";
  const holds = (candidate: string) => surfaces.every((surface) => contrast(candidate, surface) >= uiContrast);
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(own, toward, step / 20);
    if (holds(candidate)) return candidate;
  }
  return toward;
}

/** A label on `fill`: white where it holds the UI's 3:1 (as on Koi's and the systems' saturated accents), else the
 * fill's own darkest shade. */
export const inkOn = (fill: string) => (contrast("#ffffff", fill) >= uiContrast ? "#ffffff" : mix(fill, "#000000", 0.9));
