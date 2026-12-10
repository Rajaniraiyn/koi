// Installs the theme the look chooses: built for the input in use and the window's room (src/ui/space.tsx), set again
// as either changes. Imported by the app (`shell.tsx`); previews that need the theme import it too.
import { computed, effect, setColorScheme, setTheme, type Theme } from "nsh";
import base from "../../theme.json";
import { pointer, type Pointer } from "../lib/input";
import { cells, family, os } from "../lib/traits";
import { fit, inkOn } from "../theme/color";
import { accentOf, type Mode, paletteOf } from "../theme/palettes";
import { type Corners, type Look, look, lookFields } from "../theme/preferences";
import { type SystemLook, systemAnswered, systemLook } from "../theme/system";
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
 * targets (at Appearance's density) and the window's room (`room`, its width and height classes), then the look, and
 * what the system asks (`system`): its accent where the look follows it, and its High contrast palette over the
 * chosen one while the user asks the system for more contrast (an accessibility need outranks a taste). */
export function themeOf(chosen: Look, input: Pointer = pointer(), room: Space = windowClass(), system: SystemLook = systemLook()): Theme {
  const targets = { ...targetTokens(family, input), ...(chosen.density === "compact" && !cells && input !== "touch" ? compactTargets : {}) };
  // The pill's radius: half a control and the band round it, so a round control at its end shares the curve's centre
  // (`scale.ts`'s `pill`); a token so the composer and the tray grown from it round alike.
  const scale = { ...targets, "radius-pill": targets.control / 2 + targets["pill-inset"] };
  const accent = accentOf(chosen.accent, system.accent ?? undefined);
  const palette = paletteOf(system.contrast ? "contrast" : chosen.palette);
  const mode = (name: Mode) => {
    const colors = { ...base.cssVars[name], ...palette[name] };
    // The accent holds 3:1 on every surface it draws on, a button's label 3:1 on it (`color.ts`).
    const primary = fit(accent.color[name], [colors.background, colors.card, colors.popover]);
    return {
      ...colors,
      primary,
      "primary-foreground": inkOn(primary),
      ring: `color-mix(in srgb, ${primary} ${name === "light" ? 45 : 50}%, transparent)`,
      "chart-1": primary,
      ...own.colors?.[name],
    };
  };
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

/** Whether `theme` is the built-in one (theme.json), which nsh keeps with `setTheme(null)`: Koi's own accent and
 * neutrals with a desktop's lengths and a pointer. */
const varSets: (keyof Theme["cssVars"] & keyof typeof base.cssVars)[] = ["theme", "light", "dark"];
const isOwn = (theme: Theme) => varSets.every((name) => sameVars(theme.cssVars[name], base.cssVars[name]));

/** The look's fields the theme does not read: their changes leave it as it is. */
const notThemed = new Set<keyof Look>(["scheme", "leading", "conversationBackground"]);
const themed = computed(() => look(), { equals: (was, now) => lookFields.every((name) => notThemed.has(name) || was[name] === now[name]) });
const scheme = computed(() => look().scheme);

effect(() => setColorScheme(scheme()));
// Once the entry module has mounted the app, which sets the built-in theme and drops one set before it; then again as
// the look, the input or the system's look changes: a finger's targets after a touch, a pointer's after the mouse
// moves, the OS's new accent at once.
// It waits for the system's answer, as the app's mount does (`app.tsx`): queued after it, it runs once the app mounted.
void systemAnswered.then(() =>
  queueMicrotask(() =>
    effect(() => {
      const theme = themeOf(themed(), pointer(), windowClass(), systemLook());
      setTheme(isOwn(theme) ? null : theme);
    }),
  ),
);
