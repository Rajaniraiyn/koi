// What the user sets in Settings, kept on this device and applied at launch.
//
// Preferences: what Return does in the composer, which notifications show, and
// how the conversation and the sidebar show things (`display`, read where each
// is shown). Appearance (`look`): the scheme (System, Light or Dark), a palette
// of the theme's neutrals, the accent (the theme's primary, its ring and first
// chart color), the replies' text size and line height, the code's size and
// font, the controls' density and the conversation's width. The appearance is
// one theme given to nsh (`setTheme`), built from theme.json, so every class and
// component naming its tokens follows at once on every platform. (A machine's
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
/**
 * What a prompt sent while the agent works does: `steer` adds it to the running turn (the agent reads it at its next
 * step), `queue` sends it as a turn of its own once this one ends. Alt+Return (Option+Return) does the other, once.
 * Steer by default, as T3 Code and opencode do.
 */
export type FollowUp = "steer" | "queue";
export const followUp = signal<FollowUp>("steer");

/** How a time shows in the sidebar's and the palette's rows: its age (5m, 2h), the time or the day, or not at all. */
export type Times = "relative" | "absolute" | "off";
export type DiffLayout = "unified" | "split";
/**
 * How the conversation and the sidebar show things: rows' times (`ui/age.ts`), a turn's tool calls and work groups
 * opened (`expandTools`), the agent's reasoning among its work (`showReasoning`), long lines of diffs and files wrapped
 * rather than scrolled sideways (`wrapLines`), and a changes panel's layout where it is wide enough to split.
 */
export const display = signal({ times: "relative" as Times, expandTools: false, showReasoning: true, wrapLines: false, diffLayout: "unified" as DiffLayout });
export type Display = ReturnType<typeof display>;

const preferencesKey = "preferences";
const savePreferences = () => void Storage.setItem(preferencesKey, JSON.stringify({ sendKey: sendKey(), followUp: followUp(), notifyOn: notifyOn(), ...display() }));

export function setSendKey(next: SendKey) {
  sendKey.set(next);
  savePreferences();
}

export function setFollowUp(next: FollowUp) {
  followUp.set(next);
  savePreferences();
}

export function setNotifyOn(change: Partial<ReturnType<typeof notifyOn>>) {
  notifyOn.update((was) => ({ ...was, ...change }));
  savePreferences();
}

export function setDisplay(change: Partial<Display>) {
  display.update((was) => ({ ...was, ...change }));
  savePreferences();
}

/** Of what was kept, the values of `defaults`' keys that have their default's type: an older or newer Koi's others are left. */
function keptOf<T extends object>(defaults: T, kept: Record<string, unknown>, choices: Partial<Record<keyof T, readonly unknown[]>> = {}): Partial<T> {
  const taken: Partial<T> = {};
  for (const name of Object.keys(defaults) as (keyof T)[]) {
    const value = kept[name as string];
    if (typeof value === typeof defaults[name] && (choices[name]?.includes(value) ?? true)) taken[name] = value as T[keyof T];
  }
  return taken;
}

Storage.getItem(preferencesKey).then((saved) => {
  if (!saved) return;
  const kept = JSON.parse(saved) as { sendKey?: string; notifyOn?: Partial<ReturnType<typeof notifyOn>> } & Record<string, unknown>;
  if (kept.sendKey === "enter" || kept.sendKey === "mod+enter") sendKey.set(kept.sendKey);
  if (kept.followUp === "steer" || kept.followUp === "queue") followUp.set(kept.followUp);
  if (kept.notifyOn) notifyOn.update((was) => ({ ...was, ...kept.notifyOn }));
  display.update((was) => ({ ...was, ...keptOf(was, kept, { times: ["relative", "absolute", "off"], diffLayout: ["unified", "split"] }) }));
});

// Appearance

export type Scheme = "system" | "light" | "dark";
type Mode = "light" | "dark";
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

/** The neutrals a palette sets in each scheme: the surfaces, the text's three strengths and the lines. */
type Neutrals = Record<
  "background" | "foreground" | "card" | "popover" | "muted" | "muted-foreground" | "faint" | "accent" | "border" | "line" | "input" | "field" | "raised" | "sidebar" | "sidebar-border",
  string
>;
export type Palette = { id: string; label: string; detail: string; light?: Neutrals; dark?: Neutrals };

/**
 * The palettes offered: Koi's own neutrals (theme.json's), a cool slate, warm paper, and high contrast (black text on
 * white, white on true black, the lines drawn firmer). Each keeps its text readable on its surfaces (settings.test.tsx).
 */
export const palettes: Palette[] = [
  { id: "koi", label: "Koi", detail: "Neutral grays." },
  {
    id: "slate",
    label: "Slate",
    detail: "Cool blue-grays.",
    light: {
      background: "#fbfcfd",
      foreground: "#1b2430",
      card: "#ffffff",
      popover: "#ffffff",
      muted: "#f0f3f7",
      "muted-foreground": "#556171",
      faint: "#7d8898",
      accent: "#e8ecf1",
      border: "#dde3ea",
      line: "#e5e9ef",
      input: "#cbd3dd",
      field: "#ffffff",
      raised: "#edf1f5",
      sidebar: "#f2f5f8",
      "sidebar-border": "#dfe4ea",
    },
    dark: {
      background: "#13171d",
      foreground: "#e4e9f0",
      card: "#1a1f26",
      popover: "#1e242c",
      muted: "#20262e",
      "muted-foreground": "#9aa6b5",
      faint: "#768294",
      accent: "#27303a",
      border: "#2b333d",
      line: "#252c35",
      input: "#37414d",
      field: "#1a1f26",
      raised: "#242b34",
      sidebar: "#171b21",
      "sidebar-border": "#242b34",
    },
  },
  {
    id: "sand",
    label: "Sand",
    detail: "Warm paper.",
    light: {
      background: "#fbf9f5",
      foreground: "#262320",
      card: "#fffefb",
      popover: "#fffefb",
      muted: "#f2eee7",
      "muted-foreground": "#675f55",
      faint: "#8c8478",
      accent: "#ebe6dd",
      border: "#e2dcd1",
      line: "#e9e4da",
      input: "#d2cbbe",
      field: "#fffefb",
      raised: "#f1ede5",
      sidebar: "#f4f0e9",
      "sidebar-border": "#e3ddd2",
    },
    dark: {
      background: "#1a1816",
      foreground: "#ece6dc",
      card: "#221f1c",
      popover: "#26231f",
      muted: "#282521",
      "muted-foreground": "#a9a194",
      faint: "#837b70",
      accent: "#302c27",
      border: "#34302a",
      line: "#2d2a25",
      input: "#403b34",
      field: "#221f1c",
      raised: "#2b2824",
      sidebar: "#1e1c19",
      "sidebar-border": "#2b2824",
    },
  },
  {
    id: "contrast",
    label: "High contrast",
    detail: "Strongest text and lines.",
    light: {
      background: "#ffffff",
      foreground: "#000000",
      card: "#ffffff",
      popover: "#ffffff",
      muted: "#efefef",
      "muted-foreground": "#383838",
      faint: "#595959",
      accent: "#e6e6e6",
      border: "#8c8c8c",
      line: "#b3b3b3",
      input: "#737373",
      field: "#ffffff",
      raised: "#ececec",
      sidebar: "#f5f5f5",
      "sidebar-border": "#8c8c8c",
    },
    dark: {
      background: "#000000",
      foreground: "#ffffff",
      card: "#0c0c0c",
      popover: "#121212",
      muted: "#171717",
      "muted-foreground": "#cccccc",
      faint: "#a3a3a3",
      accent: "#202020",
      border: "#6e6e6e",
      line: "#404040",
      input: "#7d7d7d",
      field: "#0c0c0c",
      raised: "#1a1a1a",
      sidebar: "#000000",
      "sidebar-border": "#4d4d4d",
    },
  },
];
export const paletteOf = (id: string) => palettes.find((palette) => palette.id === id) ?? palettes[0];

/** The platform's: in a terminal, text is the terminal's own font and cells. */
const terminal = platform.idiom === "terminal";
/** Touch screens keep their touch targets: density is a pointer's. */
const touch = !platform.desktop && platform.idiom !== "mac";

/**
 * The monospaced fonts offered besides the system's (SF Mono on Apple's systems, Consolas on Windows): only families
 * every install of the system has. Linux's monospace font is the desktop's own (fontconfig's), Android's and a
 * browser's theirs, a terminal's the terminal's: those offer none.
 */
const monoFonts: Record<string, { family: string; label: string }[]> = {
  macos: [
    { family: "Menlo", label: "Menlo" },
    { family: "Monaco", label: "Monaco" },
  ],
  ios: [
    { family: "Menlo", label: "Menlo" },
    { family: "Courier New", label: "Courier New" },
  ],
  windows: [
    // Windows 11's; Windows 10 falls back to Consolas.
    { family: "Cascadia Mono, Consolas", label: "Cascadia Mono" },
    { family: "Courier New", label: "Courier New" },
  ],
};
/** The code fonts this platform can choose from, the system's first (`""`); empty where it has no choice. */
export const codeFonts: { family: string; label: string }[] = terminal || !monoFonts[platform.os] ? [] : [{ family: "", label: "System" }, ...monoFonts[platform.os]];

/** Sizes offered, in points, for replies' text and for code; each multiplied by the system's text size, as all text is. */
export const proseSizes = [13, 14, 15, 16, 17];
export const codeSizes = [11, 12, 13, 14, 15];
/** Whether this platform lets the user choose text sizes, a code font and the layout (a terminal draws in its cells). */
export const typeChoices = !terminal;
export const densityChoices = !terminal && !touch;

export type Density = "comfortable" | "compact";
/** The desktop's main pane: an island inset on the window's base, or flush with it, edge to edge beside the sidebar. */
export type Pane = "inset" | "flush";
/** How round the theme's corners are: its own, a subtler step, or square. */
export type Corners = "rounded" | "subtle" | "square";
/**
 * Whether the main pane can sit flush and the conversation grow wider: where the pane is an island (not on a phone,
 * whose page is the pane and whose one column is never wide, nor in a terminal).
 */
export const paneChoices = !terminal && platform.idiom !== "phone";
export type Width = "default" | "wide";
export type Leading = "comfortable" | "compact";

const defaultLook = {
  scheme: "system" as Scheme,
  palette: palettes[0].id,
  accent: accents[0].id,
  /** The replies' body text, in points (theme.json's `text-prose`). */
  proseSize: 14,
  /** Code blocks', diffs' and files' text, in points (`text-code`). */
  codeSize: 12,
  /** The replies' line height: relaxed for reading, or tighter to see more (`proseLeading`). */
  leading: "comfortable" as Leading,
  /** The code font's family list; `""` is the system's monospaced font (`font-mono` unset). */
  codeFont: "",
  density: "comfortable" as Density,
  width: "default" as Width,
  pane: "inset" as Pane,
  corners: "rounded" as Corners,
};
export type Look = typeof defaultLook;
export const look = signal<Look>(defaultLook);

/** The theme's tokens that differ by platform, which theme.json cannot say: Material's 48dp touch target on Android, over iOS's 44pt. */
const platformTokens: Record<string, string> = platform.os === "android" ? { "control-touch": "48px" } : {};

/** A pointer's controls a step smaller: rows, buttons and fields. */
const compactTokens = { control: "28px", "control-sm": "24px", "control-xs": "20px" };
/** The corners a step subtler, or square: controls, cards and panes alike (theme.json's are `rounded`). */
const cornerTokens: Record<Corners, Record<string, string>> = {
  rounded: {},
  subtle: { radius: "6px", "radius-control": "5px", "radius-pane": "8px" },
  square: { radius: "0px", "radius-control": "0px", "radius-pane": "0px" },
};
/** The conversation and the composer wider, for a large window. */
const wideTokens = { "thread-width": "1040px", "content-width": "992px" };

/** The theme for `chosen`: theme.json's, its sizes, the palette's neutrals and the accent over it. */
export function themeOf(chosen: Look): Theme {
  const accent = accentOf(chosen.accent);
  const palette = paletteOf(chosen.palette);
  const mode = (name: Mode) => ({
    ...base.cssVars[name],
    ...palette[name],
    primary: accent.color[name],
    "primary-foreground": accent.foreground[name],
    ring: `color-mix(in srgb, ${accent.color[name]} ${name === "light" ? 45 : 50}%, transparent)`,
    "chart-1": accent.color[name],
  });
  return {
    cssVars: {
      theme: {
        ...base.cssVars.theme,
        ...platformTokens,
        "text-prose": `${chosen.proseSize}px`,
        "text-code": `${chosen.codeSize}px`,
        ...(chosen.codeFont ? { "font-mono": chosen.codeFont } : {}),
        ...(chosen.density === "compact" && densityChoices ? compactTokens : {}),
        ...(chosen.width === "wide" ? wideTokens : {}),
        ...cornerTokens[chosen.corners],
        ...(chosen.pane === "flush" && paneChoices ? { "pane-inset": "0px" } : {}),
      },
      light: mode("light"),
      dark: mode("dark"),
    },
  };
}

/** Whether `chosen` is the theme the app was built with, which nsh then keeps (`setTheme(null)`). */
const isOwn = (chosen: Look) => !Object.keys(platformTokens).length && (Object.keys(defaultLook) as (keyof Look)[]).every((name) => name === "scheme" || chosen[name] === defaultLook[name]);

function apply() {
  const chosen = look();
  setColorScheme(chosen.scheme);
  setTheme(isOwn(chosen) ? null : themeOf(chosen));
}
if (Object.keys(platformTokens).length) apply();

const key = "appearance";

/**
 * The replies' line height, as a class: a multiple of their size, so it grows with the system's text size as theirs
 * does (a token can only be a length in points, which would not).
 */
export const proseLeading = () => (look().leading === "compact" ? "leading-normal" : "leading-relaxed");
/** Reading text's classes: Appearance's reply size (`text-prose`) and line height. */
export const proseText = () => `text-(length:--text-prose) ${proseLeading()}`;

/** Changes the appearance, at once and for the next launches. */
export function setLook(change: Partial<Look>) {
  look.update((was) => ({ ...was, ...change }));
  apply();
  void Storage.setItem(key, JSON.stringify(look()));
}

/** Gives back the appearance Koi was built with (System, its palette and accent, its sizes). */
export const resetLook = () => setLook(defaultLook);

// At launch: what was chosen last time.
Storage.getItem(key).then((saved) => {
  if (!saved) return;
  const kept = keptOf(defaultLook, JSON.parse(saved) as Record<string, unknown>, {
    scheme: ["system", "light", "dark"],
    palette: palettes.map((palette) => palette.id),
    accent: accents.map((accent) => accent.id),
    proseSize: proseSizes,
    codeSize: codeSizes,
    leading: ["comfortable", "compact"],
    codeFont: codeFonts.map((font) => font.family),
    density: ["comfortable", "compact"],
    width: ["default", "wide"],
    pane: ["inset", "flush"],
    corners: ["rounded", "subtle", "square"],
  });
  look.update((was) => ({ ...was, ...kept }));
  apply();
});
