// What the user sets in Settings, kept on this device and applied at launch:
// the appearance (System, Light or Dark) and the accent color, which replaces
// the theme's primary (and its ring and first chart color) in both schemes;
// what Return does in the composer, and which notifications show. (A machine's
// default agent, model and mode are the machine's: `Host.setDefaults`.)
import { platform, setColorScheme, setTheme, signal, Storage, type Theme } from "nsh";
import base from "../theme.json";
import type { Agent } from "./host";

/** Settings shown in the main pane (desktops) or pushed as a page (phones). */
export const settingsOpen = signal(false);

/** Settings' pages: Providers has one per agent. */
export type SettingsSection = "general" | "appearance" | Agent | "devices" | "keyboard" | "about";
/** The page the desktop's Settings shows. */
export const settingsSection = signal<SettingsSection>("general");

/** What sends a prompt on a keyboard: Return (Shift+Return for a new line), or Mod+Return (Return for a new line). Mod+Return always sends. */
export type SendKey = "enter" | "mod+enter";
export const sendKey = signal<SendKey>("enter");
/** Which notifications show: a session finished (or stopped with an error) out of sight, or one needs an approval. */
export const notifyOn = signal({ finished: true, approval: true });

const preferencesKey = "preferences";
const savePreferences = () => void Storage.setItem(preferencesKey, JSON.stringify({ sendKey: sendKey(), notifyOn: notifyOn() }));

export function setSendKey(next: SendKey) {
  sendKey.set(next);
  savePreferences();
}

export function setNotifyOn(change: Partial<ReturnType<typeof notifyOn>>) {
  notifyOn.update((was) => ({ ...was, ...change }));
  savePreferences();
}

Storage.getItem(preferencesKey).then((saved) => {
  if (!saved) return;
  const kept = JSON.parse(saved) as { sendKey?: string; notifyOn?: Partial<ReturnType<typeof notifyOn>> };
  if (kept.sendKey === "enter" || kept.sendKey === "mod+enter") sendKey.set(kept.sendKey);
  if (kept.notifyOn) notifyOn.update((was) => ({ ...was, ...kept.notifyOn }));
});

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

/** The theme's tokens that differ by platform, which theme.json cannot say: Material's 48dp touch target on Android, over iOS's 44pt. */
const platformTokens: Record<string, string> = platform.os === "android" ? { "control-touch": "48px" } : {};
const ownTheme = !Object.keys(platformTokens).length;

function themeWith(choice: Accent): Theme {
  const swap = (mode: "light" | "dark") => ({
    ...base.cssVars[mode],
    primary: choice.color[mode],
    "primary-foreground": choice.foreground[mode],
    ring: `color-mix(in srgb, ${choice.color[mode]} ${mode === "light" ? 45 : 50}%, transparent)`,
    "chart-1": choice.color[mode],
  });
  return { cssVars: { theme: { ...base.cssVars.theme, ...platformTokens }, light: swap("light"), dark: swap("dark") } };
}

function apply() {
  setColorScheme(scheme());
  // The orange is the theme's own: give back the one the app was built with, where no platform changes it.
  setTheme(accent() === accents[0].id && ownTheme ? null : themeWith(accentOf(accent())));
}
if (!ownTheme) apply();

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
