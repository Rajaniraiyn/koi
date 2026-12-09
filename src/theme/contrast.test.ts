import { expect, test } from "nsh/test";
import { themeOf } from "../app/theme";
import { contrast } from "./color";
import { accentChoices, palettes, type Pair } from "./palettes";
import { look } from "./preferences";
import type { SystemLook } from "./system";

// WCAG 2 contrast of the roles popovers, hover cards, sheets, tooltips and charts draw with, on the surfaces they draw
// on, for every palette, accent and scheme (Omarchy's themes are the OS's, not Koi's: Koi follows only the system's
// light or dark, so these are all its themes). Body text 4.5:1; large text, marks and UI 3:1. The system's accent is
// any color the user picks, so it is checked across the systems' own and the hardest a portal can report: one too
// pale for a light page and too dark for a dark one, as nsh reports colors (`#rrggbbaa`).
const systemAccents: Record<string, Pair> = {
  "macos-yellow": { light: "#ffc600ff", dark: "#ffc600ff" },
  "macos-graphite": { light: "#8c8c8cff", dark: "#8c8c8cff" },
  "windows-default": { light: "#005fb8ff", dark: "#60cdffff" },
  "android-teal": { light: "#006a60ff", dark: "#53dbc9ff" },
  "ios-blue": { light: "#007affff", dark: "#0a84ffff" },
  white: { light: "#ffffffff", dark: "#ffffffff" },
  black: { light: "#000000ff", dark: "#000000ff" },
};
/** The system's look with the accent named (none: an OS without one). */
const systemOf = (name?: string): SystemLook => ({ accent: name ? systemAccents[name] : undefined, contrast: false, reduceTransparency: false });

const surfaces = ["popover", "card", "background"];
/** Ink on the surfaces a popup, a card or the page draws: body text. */
const text = ["popover-foreground", "card-foreground", "foreground", "muted-foreground"];
/** Marks (a chart's bars, lines and dots) and the accent as a control. */
const marks = ["primary", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"];

function failuresOf(at: string, theme: ReturnType<typeof themeOf>) {
  const failures: string[] = [];
  for (const mode of ["light", "dark"] as const) {
    const vars = theme.cssVars[mode] ?? {};
    const color = (name: string) => {
      let value = String(vars[name]);
      while (value.startsWith("var(--")) value = String(vars[value.slice(6, -1)]);
      return value;
    };
    const check = (ink: string, surface: string, least: number) => {
      const ratio = contrast(color(ink), color(surface));
      if (ratio < least) failures.push(`${at}/${mode}: ${ink} ${color(ink)} on ${surface} ${color(surface)} is ${ratio.toFixed(2)}:1, needs ${least}`);
    };
    for (const surface of surfaces) for (const ink of text) check(ink, surface, 4.5);
    for (const surface of surfaces) for (const mark of marks) check(mark, surface, 3);
    // A button's label on the accent: medium-weight UI text, held to the large-text bar as the palette test does.
    check("primary-foreground", "primary", 3);
    // Tertiary text is a hint beside content that says the same elsewhere; it holds the UI's 3:1.
    for (const surface of surfaces) check("faint", surface, 3);
  }
  return failures;
}

test("popover, card and chart text and marks keep their contrast in every palette, accent and scheme", () => {
  const failures: string[] = [];
  for (const palette of palettes)
    for (const accent of accentChoices)
      for (const system of [undefined, ...Object.keys(systemAccents)])
        failures.push(...failuresOf(`${palette.id}/${accent}/${system ?? "none"}`, themeOf({ ...look(), palette: palette.id, accent }, undefined, undefined, systemOf(system))));
  expect(failures).toEqual([]);
});

test("the system's accent is Koi's own where the OS has none, and the system's contrast brings the High contrast palette", () => {
  const vars = (system: SystemLook, palette = "koi") => themeOf({ ...look(), palette, accent: "system" }, undefined, undefined, system).cssVars;
  expect(themeOf({ ...look(), accent: "orange" }, undefined, undefined, systemOf()).cssVars.light?.primary).toBe(vars(systemOf()).light?.primary);
  // The system's own shade where it already holds, as the OS draws it.
  expect(vars(systemOf("windows-default")).light?.primary).toBe("#005fb8");
  expect(vars(systemOf("windows-default")).dark?.primary).toBe("#60cdff");
  // More contrast asked of the system: the High contrast palette's neutrals, whichever one the look chose.
  const contrasted = vars({ ...systemOf(), contrast: true }, "sand");
  expect(contrasted.light?.background).toBe(palettes.find((palette) => palette.id === "contrast")?.light?.background);
});
