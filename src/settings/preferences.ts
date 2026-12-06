// Persisted settings: each signal is validated by a schema whose every field falls back to its own default (`.catch`).
import { computed, effect, platform, setColorScheme, setTheme, type Theme } from "nsh";
import { z } from "zod";
import base from "../../theme.json";
import { persisted } from "../lib/persisted";
import { android, phone, terminal, touch } from "../lib/platform";
import { accentOf, accents, type Mode, paletteOf, palettes } from "./palettes";

const oneOf = <T extends string | number>(allowed: readonly T[], fallback: T) => z.custom<T>((value) => allowed.some((each) => each === value)).catch(fallback);

const displaySchema = z.object({
  times: z.enum(["relative", "absolute", "off"]).catch("relative"),
  expandTools: z.boolean().catch(false),
  showReasoning: z.boolean().catch(true),
  wrapLines: z.boolean().catch(false),
  diffLayout: z.enum(["unified", "split"]).catch("unified"),
});
const notifySchema = z.object({
  finished: z.boolean().catch(true),
  approval: z.boolean().catch(true),
});
const preferencesSchema = displaySchema.extend({
  /** Mod+Return always sends; `sendKey` picks whether plain Return does. */
  sendKey: z.enum(["enter", "mod+enter"]).catch("enter"),
  /** `steer` adds the prompt to the running turn, `queue` sends it as a turn of its own once this one ends. */
  followUp: z.enum(["steer", "queue"]).catch("steer"),
  notifyOn: notifySchema.catch(notifySchema.parse({})),
});

type Preferences = z.infer<typeof preferencesSchema>;
type Display = z.infer<typeof displaySchema>;
type NotifyOn = z.infer<typeof notifySchema>;
type SendKey = Preferences["sendKey"];
type FollowUp = Preferences["followUp"];

const preferences = persisted("preferences", preferencesSchema.parse({}), preferencesSchema);

export const sendKey = computed(() => preferences().sendKey);
export const followUp = computed(() => preferences().followUp);
export const notifyOn = computed(() => preferences().notifyOn);
/** A new value only when a display field changed, so readers do not rerun for other preferences. */
export const display = computed(() => displaySchema.parse(preferences()), { equals: (was, now) => displaySchema.keyof().options.every((name) => was[name] === now[name]) });

const setPreferences = (change: Partial<Preferences>) => preferences.update((was) => ({ ...was, ...change }));
export const setSendKey = (sendKey: SendKey) => setPreferences({ sendKey });
export const setFollowUp = (followUp: FollowUp) => setPreferences({ followUp });
export const setNotifyOn = (change: Partial<NotifyOn>) => setPreferences({ notifyOn: { ...notifyOn(), ...change } });
export const setDisplay = (change: Partial<Display>) => setPreferences(change);

/** Monospaced families every install of the OS has, besides the system's; Linux, Android, web and terminals offer none. */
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
/** The system's font first (`""`); empty where there is no choice. */
export const codeFonts: { family: string; label: string }[] = terminal || !monoFonts[platform.os] ? [] : [{ family: "", label: "System" }, ...monoFonts[platform.os]];
/** Sizes offered in points, scaled by the system's text size. */
export const proseSizes = [13, 14, 15, 16, 17];
export const codeSizes = [11, 12, 13, 14, 15];
export const typeChoices = !terminal;
export const densityChoices = !terminal && !touch;
export const paneChoices = !terminal && !phone;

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
  proseSize: oneOf(proseSizes, 14),
  codeSize: oneOf(codeSizes, 12),
  leading: z.enum(["comfortable", "compact"]).catch("comfortable"),
  /** The code font's family list; `""` is the system's monospaced font (`font-mono` unset). */
  codeFont: oneOf(
    codeFonts.map((font) => font.family),
    "",
  ),
  density: z.enum(["comfortable", "compact"]).catch("comfortable"),
  width: z.enum(["default", "wide"]).catch("default"),
  pane: z.enum(["inset", "flush"]).catch("inset"),
  corners: z.enum(["rounded", "subtle", "square"]).catch("rounded"),
});

type Look = z.infer<typeof lookSchema>;
export type Scheme = Look["scheme"];
export type Corners = Look["corners"];

const defaultLook = lookSchema.parse({});
export const look = persisted("appearance", defaultLook, lookSchema);

/** Material's 48dp touch target on Android, over theme.json's iOS 44pt. */
const platformTokens: Record<string, string> = android ? { "control-touch": "48px" } : {};

const compactTokens = { control: "28px", "control-sm": "24px", "control-xs": "20px" };
const cornerTokens: Record<Corners, Record<string, string>> = {
  rounded: {},
  subtle: { radius: "6px", "radius-control": "5px", "radius-pane": "8px" },
  square: { radius: "0px", "radius-control": "0px", "radius-pane": "0px" },
};
const wideTokens = { "thread-width": "1040px", "content-width": "992px" };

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

/** Whether `chosen` is the built-in theme, which nsh keeps with `setTheme(null)`. */
const isOwn = (chosen: Look) => !Object.keys(platformTokens).length && lookSchema.keyof().options.every((name) => name === "scheme" || chosen[name] === defaultLook[name]);

effect(() => {
  const chosen = look();
  setColorScheme(chosen.scheme);
  setTheme(isOwn(chosen) ? null : themeOf(chosen));
});

/** A class, not a token: a multiple of the size grows with the system's text size, a length in points would not. */
export const proseLeading = () => (look().leading === "compact" ? "leading-normal" : "leading-relaxed");
export const proseText = () => `text-(length:--text-prose) ${proseLeading()}`;

export const setLook = (change: Partial<Look>) => look.update((was) => ({ ...was, ...change }));

export const resetLook = () => look.set(defaultLook);
