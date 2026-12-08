import { expect, test } from "nsh/test";
import { themeOf } from "../app/theme";
import { accents, palettes } from "./palettes";
import { look } from "./preferences";

// WCAG 2 contrast of the roles popovers, hover cards, sheets, tooltips and charts draw with, on the surfaces they draw
// on, for every palette, accent and scheme (Omarchy's themes are the OS's, not Koi's: Koi follows only the system's
// light or dark, so these are all its themes). Body text 4.5:1; large text, marks and UI 3:1.
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one: string, other: string) => {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

const surfaces = ["popover", "card", "background"];
/** Ink on the surfaces a popup, a card or the page draws: body text. */
const text = ["popover-foreground", "card-foreground", "foreground", "muted-foreground"];
/** Marks (a chart's bars, lines and dots) and the accent as a control. */
const marks = ["primary", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"];

test("popover, card and chart text and marks keep their contrast in every palette, accent and scheme", () => {
  const failures: string[] = [];
  for (const palette of palettes)
    for (const accent of accents) {
      const theme = themeOf({ ...look(), palette: palette.id, accent: accent.id });
      for (const mode of ["light", "dark"] as const) {
        const vars = theme.cssVars[mode] ?? {};
        const color = (name: string) => {
          let value = String(vars[name]);
          while (value.startsWith("var(--")) value = String(vars[value.slice(6, -1)]);
          return value;
        };
        const check = (ink: string, surface: string, least: number) => {
          const ratio = contrast(color(ink), color(surface));
          if (ratio < least) failures.push(`${palette.id}/${accent.id}/${mode}: ${ink} ${color(ink)} on ${surface} ${color(surface)} is ${ratio.toFixed(2)}:1, needs ${least}`);
        };
        for (const surface of surfaces) for (const ink of text) check(ink, surface, 4.5);
        for (const surface of surfaces) for (const mark of marks) check(mark, surface, 3);
        // A button's label on the accent: medium-weight UI text, held to the large-text bar as the palette test does.
        check("primary-foreground", "primary", 3);
        // Tertiary text is a hint beside content that says the same elsewhere; it holds the UI's 3:1.
        for (const surface of surfaces) check("faint", surface, 3);
      }
    }
  expect(failures).toEqual([]);
});
