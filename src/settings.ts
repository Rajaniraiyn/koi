// What the user sets in Settings, kept on this device and applied at launch:
// the appearance (System, Light or Dark) and the accent color, which replaces
// the theme's primary (and its ring and first chart color) in both schemes.
import { setColorScheme, setTheme, signal, Storage, type Theme } from "nsh";
import base from "../theme.json";

/** Settings shown in the main pane (desktops) or pushed as a page (phones). */
export const settingsOpen = signal(false);

export type Scheme = "system" | "light" | "dark";
type Pair = { light: string; dark: string };
export type Accent = { id: string; label: string; color: Pair; foreground: Pair };

/** The accents offered: the theme's own orange first. */
export const accents: Accent[] = [
  { id: "orange", label: "Orange", color: { light: "#ea580c", dark: "#f97316" }, foreground: { light: "#ffffff", dark: "#140a02" } },
  { id: "blue", label: "Blue", color: { light: "#2563eb", dark: "#3b82f6" }, foreground: { light: "#ffffff", dark: "#ffffff" } },
  { id: "violet", label: "Violet", color: { light: "#7c3aed", dark: "#8b5cf6" }, foreground: { light: "#ffffff", dark: "#ffffff" } },
  { id: "green", label: "Green", color: { light: "#16a34a", dark: "#22c55e" }, foreground: { light: "#ffffff", dark: "#04140a" } },
  { id: "rose", label: "Rose", color: { light: "#e11d48", dark: "#f43f5e" }, foreground: { light: "#ffffff", dark: "#ffffff" } },
  { id: "graphite", label: "Graphite", color: { light: "#3f3f46", dark: "#d4d4d8" }, foreground: { light: "#ffffff", dark: "#18181b" } },
];
export const accentOf = (id: string) => accents.find((accent) => accent.id === id) ?? accents[0];

export const scheme = signal<Scheme>("system");
export const accent = signal(accents[0].id);

const key = "appearance";

function themeWith(choice: Accent): Theme {
  const swap = (mode: "light" | "dark") => ({
    ...base.cssVars[mode],
    primary: choice.color[mode],
    "primary-foreground": choice.foreground[mode],
    ring: `color-mix(in srgb, ${choice.color[mode]} ${mode === "light" ? 45 : 50}%, transparent)`,
    "chart-1": choice.color[mode],
  });
  return { cssVars: { theme: base.cssVars.theme, light: swap("light"), dark: swap("dark") } };
}

function apply() {
  setColorScheme(scheme());
  // The orange is the theme's own: give back the one the app was built with.
  setTheme(accent() === accents[0].id ? null : themeWith(accentOf(accent())));
}

const save = () => void Storage.setItem(key, JSON.stringify({ scheme: scheme(), accent: accent() }));

export function setScheme(next: Scheme) {
  scheme.set(next);
  apply();
  save();
}

export function setAccent(id: string) {
  accent.set(accentOf(id).id);
  apply();
  save();
}

// At launch: what was chosen last time.
Storage.getItem(key).then((saved) => {
  if (!saved) return;
  const { scheme: kept, accent: chosen } = JSON.parse(saved) as { scheme?: Scheme; accent?: string };
  if (kept === "light" || kept === "dark" || kept === "system") scheme.set(kept);
  if (chosen) accent.set(accentOf(chosen).id);
  apply();
});
