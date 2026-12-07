// Installs the theme the look chooses: built for the input in use and the window's room (src/ui/space.tsx), set again
// as either changes. Imported by the app (`shell.tsx`); previews that need the theme import it too.
import { effect, setColorScheme, setTheme, type Theme } from "nsh";
import base from "../../theme.json";
import { pointer, type Pointer } from "../lib/input";
import { cells, family, os } from "../lib/traits";
import { accentOf, type Mode, paletteOf } from "../theme/palettes";
import { type Corners, defaultLook, type Look, look, lookSchema } from "../theme/preferences";
import { asVars, compactTargets, familyTokens, osTokens, roomTokens, targetTokens } from "../theme/tokens";
import { type Space, windowClass } from "../ui/space";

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
        ...(chosen.pane === "flush" && !cells && room.width !== "compact" ? { "pane-inset": "0px" } : {}),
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
const isOwn = (chosen: Look, theme: Theme) =>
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
