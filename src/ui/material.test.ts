import { expect, open, test } from "nsh/test";
import { palettes } from "../theme/palettes";
import { themeOf } from "../app/theme";
import { look } from "../theme/preferences";
import { fills, material } from "./material";

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one: number[], other: number[]) => {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

test("each kind's fill class is its color at its alpha", () => {
  for (const fill of Object.values(fills)) expect(fill.translucent).toBe(fill.alpha === 1 ? `bg-${fill.color}` : `bg-${fill.color}/${Math.round(fill.alpha * 100)}`);
});

// A floating surface is outside the page's tree, so a text with no color of its own in it was the engine's black.
test("each kind sets the ink of its fill, so a text with no color of its own reads on it", () => {
  for (const kind of Object.keys(fills) as (keyof typeof fills)[])
    expect([kind, material(kind).class.includes(`text-${fills[kind].color}-foreground`)]).toEqual([kind, true]);
});

// The blur averages what passes behind; the worst is a field of black or white as large as the surface (an image), where
// text keeps WCAG AA and secondary text AA for large text and controls. Over the page itself it does far better.
test("text stays readable on every translucent fill over black and over white, in every palette and scheme", () => {
  for (const palette of palettes) {
    const theme = themeOf({ ...look(), palette: palette.id });
    for (const mode of ["light", "dark"] as const) {
      const vars = theme.cssVars[mode] ?? {};
      const color = (name: string) => {
        let value = String(vars[name]);
        while (value.startsWith("var(--")) value = String(vars[value.slice(6, -1)]);
        return channels(value);
      };
      for (const [kind, fill] of Object.entries(fills))
        for (const behind of [[0, 0, 0], [1, 1, 1]]) {
          const surface = color(fill.color).map((c, at) => c * fill.alpha + behind[at] * (1 - fill.alpha));
          const at = `${palette.id} ${mode} ${kind} over ${behind[0] ? "white" : "black"}`;
          expect([at, contrast(color("foreground"), surface) >= 4.5]).toEqual([at, true]);
          expect([at, contrast(color("muted-foreground"), surface) >= 3]).toEqual([at, true]);
        }
    }
  }
});

// Linux and Android before 12 blur with a shader; Windows and the web with a backdrop filter; Apple's with their own.
test("the composer and its popovers draw on every platform's material", async () => {
  for (const platform of ["linux", "windows", "web", "macos", "android", "ios"] as const) {
    const app = await open("../composer/composer.preview.tsx", { platform, width: 760, height: 900 });
    await app.waitFor("label:Mentions >> label:Prompt");
    await app.type("label:Mentions >> label:Prompt", "/");
    await app.waitFor("label:Commands >> label:Command /review");
  }
});
