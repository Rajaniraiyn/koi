// What the user sets in Settings, kept on this device and applied at launch.
//
// Two persisted signals, each validated by a schema whose every field falls back to its own default (`.catch`): an
// older or newer Koi's extra, missing or unfit fields cost only themselves, and the schema parsing `{}` is the
// defaults, so a choice's type, its allowed values and its default are written once.
//
// Preferences ("preferences"): what Return does in the composer, which notifications show, and how the conversation
// and the sidebar show things (`display`, read where each is shown). Appearance ("appearance", `look`): the scheme
// (System, Light or Dark), a palette of the theme's neutrals, the accent (the theme's primary, its ring and first
// chart color), the replies' text size and line height, the code's size and font, the controls' density, the pane,
// the corners and the conversation's width. The appearance is one theme given to nsh (`setTheme`), built from
// theme.json, so every class and component naming its tokens follows at once on every platform. (A machine's default
// agent, model and mode are the machine's: `Host.setDefaults`.)
import { computed, effect, platform, setColorScheme, setTheme, signal, type Theme } from "nsh";
import { z } from "zod";
import base from "../../theme.json";
import type { Agent } from "../host";
import { persisted } from "../lib/persisted";
import { terminal, touch } from "../lib/platform";
import { accentOf, accents, type Mode, paletteOf, palettes } from "./palettes";

export * from "./palettes";

/** Settings shown in the main pane (desktops) or pushed as a page (phones). */
export const settingsOpen = signal(false);

/** Settings' pages: Providers has one per agent. */
export type SettingsSection = "general" | "appearance" | Agent | "devices" | "keyboard" | "about";
/** The page the desktop's Settings shows. */
export const settingsSection = signal<SettingsSection>("general");

/** A value of `allowed`, else `fallback`. */
const oneOf = <T extends string | number>(allowed: readonly T[], fallback: T) => z.custom<T>((value) => allowed.some((each) => each === value)).catch(fallback);

// Preferences

/**
 * How the conversation and the sidebar show things: rows' times (`ui/age.ts`: their age (5m, 2h), the time or the day,
 * or none), a turn's tool calls and work groups opened (`expandTools`), the agent's reasoning among its work
 * (`showReasoning`), long lines of diffs and files wrapped rather than scrolled sideways (`wrapLines`), and a changes
 * panel's layout where it is wide enough to split.
 */
const displaySchema = z.object({
  times: z.enum(["relative", "absolute", "off"]).catch("relative"),
  expandTools: z.boolean().catch(false),
  showReasoning: z.boolean().catch(true),
  wrapLines: z.boolean().catch(false),
  diffLayout: z.enum(["unified", "split"]).catch("unified"),
});
const notifySchema = z.object({
  /** A session finished (or stopped with an error) out of sight. */
  finished: z.boolean().catch(true),
  /** A session needs an approval. */
  approval: z.boolean().catch(true),
});
const preferencesSchema = displaySchema.extend({
  /** What sends a prompt on a keyboard: Return (Shift+Return for a new line), or Mod+Return (Return for a new line). Mod+Return always sends. */
  sendKey: z.enum(["enter", "mod+enter"]).catch("enter"),
  /**
   * What a prompt sent while the agent works does: `steer` adds it to the running turn (the agent reads it at its next
   * step), `queue` sends it as a turn of its own once this one ends. Alt+Return (Option+Return) does the other, once.
   * Steer by default, as T3 Code and opencode do.
   */
  followUp: z.enum(["steer", "queue"]).catch("steer"),
  notifyOn: notifySchema.catch(notifySchema.parse({})),
});

export type Preferences = z.infer<typeof preferencesSchema>;
export type Display = z.infer<typeof displaySchema>;
export type NotifyOn = z.infer<typeof notifySchema>;
export type SendKey = Preferences["sendKey"];
export type FollowUp = Preferences["followUp"];
export type Times = Display["times"];
export type DiffLayout = Display["diffLayout"];

const preferences = persisted("preferences", preferencesSchema.parse({}), preferencesSchema);

export const sendKey = computed(() => preferences().sendKey);
export const followUp = computed(() => preferences().followUp);
export const notifyOn = computed(() => preferences().notifyOn);
/** The display choices, a new value only when one changed: what reads one is not run again for another preference. */
export const display = computed(() => displaySchema.parse(preferences()), { equals: (was, now) => displaySchema.keyof().options.every((name) => was[name] === now[name]) });

export const setPreferences = (change: Partial<Preferences>) => preferences.update((was) => ({ ...was, ...change }));
export const setSendKey = (sendKey: SendKey) => setPreferences({ sendKey });
export const setFollowUp = (followUp: FollowUp) => setPreferences({ followUp });
export const setNotifyOn = (change: Partial<NotifyOn>) => setPreferences({ notifyOn: { ...notifyOn(), ...change } });
export const setDisplay = (change: Partial<Display>) => setPreferences(change);

// Appearance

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
/**
 * Whether the main pane can sit flush and the conversation grow wider: where the pane is an island (not on a phone,
 * whose page is the pane and whose one column is never wide, nor in a terminal).
 */
export const paneChoices = !terminal && platform.idiom !== "phone";

const lookSchema = z.object({
  scheme: z.enum(["system", "light", "dark"]).catch("system"),
  palette: oneOf(
    palettes.map((palette) => palette.id),
    palettes[0].id,
  ),
  accent: oneOf(
    accents.map((accent) => accent.id),
    accents[0].id,
  ),
  /** The replies' body text, in points (theme.json's `text-prose`). */
  proseSize: oneOf(proseSizes, 14),
  /** Code blocks', diffs' and files' text, in points (`text-code`). */
  codeSize: oneOf(codeSizes, 12),
  /** The replies' line height: relaxed for reading, or tighter to see more (`proseLeading`). */
  leading: z.enum(["comfortable", "compact"]).catch("comfortable"),
  /** The code font's family list; `""` is the system's monospaced font (`font-mono` unset). */
  codeFont: oneOf(
    codeFonts.map((font) => font.family),
    "",
  ),
  /** The height of rows, buttons and fields. */
  density: z.enum(["comfortable", "compact"]).catch("comfortable"),
  /** How wide replies and the composer grow in a large window. */
  width: z.enum(["default", "wide"]).catch("default"),
  /** The desktop's main pane: an island inset on the window's base, or flush with it, edge to edge beside the sidebar. */
  pane: z.enum(["inset", "flush"]).catch("inset"),
  /** How round the theme's corners are: its own, a subtler step, or square. */
  corners: z.enum(["rounded", "subtle", "square"]).catch("rounded"),
});

export type Look = z.infer<typeof lookSchema>;
export type Scheme = Look["scheme"];
export type Density = Look["density"];
export type Pane = Look["pane"];
export type Corners = Look["corners"];
export type Width = Look["width"];
export type Leading = Look["leading"];

const defaultLook = lookSchema.parse({});
export const look = persisted("appearance", defaultLook, lookSchema);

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
const isOwn = (chosen: Look) => !Object.keys(platformTokens).length && lookSchema.keyof().options.every((name) => name === "scheme" || chosen[name] === defaultLook[name]);

// The one derivation: whatever the appearance is (the default, the kept one once it loads, a change) is nsh's theme.
effect(() => {
  const chosen = look();
  setColorScheme(chosen.scheme);
  setTheme(isOwn(chosen) ? null : themeOf(chosen));
});

/**
 * The replies' line height, as a class: a multiple of their size, so it grows with the system's text size as theirs
 * does (a token can only be a length in points, which would not).
 */
export const proseLeading = () => (look().leading === "compact" ? "leading-normal" : "leading-relaxed");
/** Reading text's classes: Appearance's reply size (`text-prose`) and line height. */
export const proseText = () => `text-(length:--text-prose) ${proseLeading()}`;

/** Changes the appearance, at once and for the next launches. */
export const setLook = (change: Partial<Look>) => look.update((was) => ({ ...was, ...change }));

/** Gives back the appearance Koi was built with (System, its palette and accent, its sizes). */
export const resetLook = () => look.set(defaultLook);
