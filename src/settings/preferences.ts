// Persisted settings: each signal is validated by a schema whose every field falls back to its own default (`.catch`).
import { computed, effect, setColorScheme, setTheme, type Theme } from "nsh";
import { z } from "zod";
import base from "../../theme.json";
import { pointer, type Pointer } from "../lib/input";
import { persisted } from "../lib/persisted";
import { type Space, stacked, windowClass } from "../ui/space";
import { cells, family, likelyPointer, os } from "../lib/traits";
import { accentOf, accents, type Mode, paletteOf, palettes } from "./palettes";
import { asVars, compactTargets, familyTokens, osTokens, roomTokens, targetTokens } from "./tokens";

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
  /** Two quiet clips when a session finishes or needs you out of sight (`src/app/feedback.ts`); opt-in. */
  sounds: z.boolean().catch(false),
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
export const sounds = computed(() => preferences().sounds);
/** A new value only when a display field changed, so readers do not rerun for other preferences. */
export const display = computed(() => displaySchema.parse(preferences()), { equals: (was, now) => displaySchema.keyof().options.every((name) => was[name] === now[name]) });

const setPreferences = (change: Partial<Preferences>) => preferences.update((was) => ({ ...was, ...change }));
export const setSendKey = (sendKey: SendKey) => setPreferences({ sendKey });
export const setFollowUp = (followUp: FollowUp) => setPreferences({ followUp });
export const setSounds = (sounds: boolean) => setPreferences({ sounds });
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
export const codeFonts: { family: string; label: string }[] = cells || !monoFonts[os] ? [] : [{ family: "", label: "System" }, ...monoFonts[os]];
/** Sizes offered in points, scaled by the system's text size. */
export const proseSizes = [13, 14, 15, 16, 17];
export const codeSizes = [11, 12, 13, 14, 15];
export const typeChoices = !cells;
/** Input: offered where a pointer is the likely input (a desktop, its touch screen too: the row must not vanish under
 * the finger tapping it) or is in use (a phone or tablet with a mouse). Compact density applies only while a pointer is
 * in use (`themeOf`). Read it in a binding. */
export const densityChoices = () => !cells && (likelyPointer !== "touch" || pointer() !== "touch");
/** The main pane's inset and the conversation's width matter only side by side: a stacked page is the window. */
export const paneChoices = () => !cells && !stacked();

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
  // The OS family's reading sizes (a fixed choice for the run, so a saved look never shifts under the input).
  proseSize: oneOf(proseSizes, familyTokens[family]["text-prose"]),
  codeSize: oneOf(codeSizes, familyTokens[family]["text-code"]),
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

/** The OS's token layer (`tokens.ts`), fixed for the run. */
const own = osTokens[os] ?? {};
/** A radius of the OS (theme.json's, under the OS's own), which Appearance's corners soften or square: `subtle` keeps
 * the softer of the OS's and its own, so it never rounds more than the OS does (Windows' 4-point controls). */
const radiusOf = (name: "radius" | "radius-control" | "radius-pane") => own.lengths?.[name] ?? Number.parseFloat(base.cssVars.theme[name]);
const cornerTokens: Record<Corners, Partial<Record<"radius" | "radius-control" | "radius-pane", number>>> = {
  rounded: {},
  subtle: { radius: Math.min(radiusOf("radius"), 6), "radius-control": Math.min(radiusOf("radius-control"), 5), "radius-pane": Math.min(radiusOf("radius-pane"), 8) },
  square: { radius: 0, "radius-control": 0, "radius-pane": 0 },
};
const wideTokens = { "thread-width": "1040px", "content-width": "992px" };

/** The theme for `chosen` with `input` in use: theme.json, the OS family's tokens and the OS's over them, the input's
 * targets (at Appearance's density) and the window's room (`room`, its width and height classes), then the look. */
export function themeOf(chosen: Look, input: Pointer = pointer(), room: Space = windowClass()): Theme {
  const scale = { ...targetTokens(family, input), ...(chosen.density === "compact" && !cells && input !== "touch" ? compactTargets : {}) };
  const accent = accentOf(chosen.accent);
  const palette = paletteOf(chosen.palette);
  const mode = (name: Mode) => ({
    ...base.cssVars[name],
    ...palette[name],
    primary: accent.color[name],
    "primary-foreground": accent.foreground[name],
    ring: `color-mix(in srgb, ${accent.color[name]} ${name === "light" ? 45 : 50}%, transparent)`,
    "chart-1": accent.color[name],
    ...own.colors?.[name],
  });
  return {
    cssVars: {
      theme: {
        ...base.cssVars.theme,
        ...asVars({ ...familyTokens[family], ...own.lengths, ...scale, ...roomTokens(room, input, scale) }),
        ...(own.font ? { "font-sans": own.font } : {}),
        ...asVars({ "text-prose": chosen.proseSize, "text-code": chosen.codeSize }),
        ...(chosen.codeFont ? { "font-mono": chosen.codeFont } : {}),
        ...(chosen.width === "wide" ? wideTokens : {}),
        ...asVars(cornerTokens[chosen.corners]),
        ...(chosen.pane === "flush" && paneChoices() ? { "pane-inset": "0px" } : {}),
      },
      light: mode("light"),
      dark: mode("dark"),
    },
  };
}

type Vars = Theme["cssVars"]["theme"];
const sameVars = (one: Vars = {}, other: Vars = {}) => Object.keys(one).length === Object.keys(other).length && Object.entries(one).every(([name, value]) => String(other[name]) === String(value));

/** Whether `theme`, made of `chosen`, is the built-in one, which nsh keeps with `setTheme(null)`: the default look (its
 * colors are theme.json's) with theme.json's lengths, which a desktop shows with a pointer. */
export const isOwn = (chosen: Look, theme: Theme) =>
  lookSchema.keyof().options.every((name) => name === "scheme" || chosen[name] === defaultLook[name]) && sameVars(theme.cssVars.theme, base.cssVars.theme);

effect(() => setColorScheme(look().scheme));
// Once the entry module has mounted the app, which sets the built-in theme and drops one set before it; then again as
// the look or the input changes: a finger's targets after a touch, a pointer's after the mouse moves.
queueMicrotask(() =>
  effect(() => {
    const chosen = look();
    const theme = themeOf(chosen, pointer(), windowClass());
    setTheme(isOwn(chosen, theme) ? null : theme);
  }),
);

/** A class, not a token: a multiple of the size grows with the system's text size, a length in points would not. */
export const proseLeading = () => (look().leading === "compact" ? "leading-normal" : "leading-relaxed");
export const proseText = () => `text-(length:--text-prose) ${proseLeading()}`;

export const setLook = (change: Partial<Look>) => look.update((was) => ({ ...was, ...change }));

export const resetLook = () => look.set(defaultLook);
