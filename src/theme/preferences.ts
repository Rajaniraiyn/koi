// Persisted settings: each signal is validated by a schema whose every field falls back to its own default (`.catch`).
import { computed, token } from "nsh";
import { z } from "zod";
import { pointer } from "../lib/input";
import { persisted } from "../lib/persisted";
import { cells, family, likelyPointer, os } from "../lib/traits";
import { accentChoices, palettes, systemAccent } from "./palettes";
import { familyTokens } from "./tokens";
import { eased } from "../ui/gradient";

const oneOf = <T extends string | number>(allowed: readonly T[], fallback: T) => z.custom<T>((value) => allowed.some((each) => each === value)).catch(fallback);

const displaySchema = z.object({
  times: z.enum(["relative", "absolute", "off"]).catch("relative"),
  activity: z.enum(["full", "failures", "quiet", "zen"]).catch("full"),
  expandTools: z.boolean().catch(true),
  showReasoning: z.boolean().catch(true),
  wrapLines: z.boolean().catch(false),
  diffLayout: z.enum(["unified", "split"]).catch("unified"),
});
const notifySchema = z.object({
  finished: z.boolean().catch(true),
  approval: z.boolean().catch(true),
});
/** Suggesting a compaction to a conversation whose provider cache expired (`conversation/stale-cache.tsx`): above `tokens`. */
const staleSchema = z.object({
  suggest: z.boolean().catch(true),
  tokens: z.number().int().positive().catch(200_000),
});
const preferencesSchema = displaySchema.extend({
  /** Mod+Return always sends; `sendKey` picks whether plain Return does. */
  sendKey: z.enum(["enter", "mod+enter"]).catch("enter"),
  /** `steer` adds the prompt to the running turn, `queue` sends it as a turn of its own once this one ends. */
  followUp: z.enum(["steer", "queue"]).catch("steer"),
  notifyOn: notifySchema.catch(notifySchema.parse({})),
  /** Two quiet clips when a session finishes or needs you out of sight (`src/ui/feedback.ts`); opt-in. */
  sounds: z.boolean().catch(false),
  /** The channel of a press's, a toggle's or a snap's feedback where the OS leaves it to the app (`src/ui/feedback.ts`):
   * its haptics by default (none where there are none), or nothing. */
  interfaceFeedback: z.enum(["haptics", "off"]).catch("haptics"),
  staleCache: staleSchema.catch(staleSchema.parse({})),
  /** The prompt tracker beside the conversation: a rail of ticks under a pointer, a scrubber under a finger
   * (`conversation/turn-rail.tsx`, `turn-scrubber.tsx`). On by default. */
  promptTracker: z.boolean().catch(true),
  /** Where a web link pressed in Koi opens (`app/links.ts`): Koi's browser panel, beside the conversation it was in, or
   * the system's browser. Koi's by default, as a dev server's page always opened there: following a link keeps the
   * conversation in view, and the panel's Open in browser is one press away. */
  webLinks: z.enum(["koi", "system"]).catch("koi"),
});

type Preferences = z.infer<typeof preferencesSchema>;
type Display = z.infer<typeof displaySchema>;
export type Activity = Display["activity"];
type NotifyOn = z.infer<typeof notifySchema>;
type SendKey = Preferences["sendKey"];
type FollowUp = Preferences["followUp"];
export type InterfaceFeedback = Preferences["interfaceFeedback"];

const preferences = persisted("preferences", preferencesSchema.parse({}), preferencesSchema);

export const sendKey = computed(() => preferences().sendKey);
export const followUp = computed(() => preferences().followUp);
export const notifyOn = computed(() => preferences().notifyOn);
export const sounds = computed(() => preferences().sounds);
export const interfaceFeedback = computed(() => preferences().interfaceFeedback);
export const staleCache = computed(() => preferences().staleCache);
export const webLinks = computed(() => preferences().webLinks);
export const promptTracker = computed(() => preferences().promptTracker);
/** A new value only when a display field changed, so readers do not rerun for other preferences. */
export const display = computed(() => displaySchema.parse(preferences()), { equals: (was, now) => displaySchema.keyof().options.every((name) => was[name] === now[name]) });

const setPreferences = (change: Partial<Preferences>) => preferences.update((was) => ({ ...was, ...change }));
export const setSendKey = (sendKey: SendKey) => setPreferences({ sendKey });
export const setFollowUp = (followUp: FollowUp) => setPreferences({ followUp });
export const setPromptTracker = (promptTracker: boolean) => setPreferences({ promptTracker });
export const setSounds = (sounds: boolean) => setPreferences({ sounds });
export const setInterfaceFeedback = (interfaceFeedback: InterfaceFeedback) => setPreferences({ interfaceFeedback });
export type WebLinks = Preferences["webLinks"];
export const setWebLinks = (webLinks: WebLinks) => setPreferences({ webLinks });
export const setStaleCache = (change: Partial<z.infer<typeof staleSchema>>) => setPreferences({ staleCache: { ...staleCache(), ...change } });
/** The token thresholds Settings offers (T3 Code's default is 200k). */
export const staleTokenChoices = [100_000, 200_000, 400_000, 1_000_000];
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

const lookSchema = z.object({
  scheme: z.enum(["system", "light", "dark"]).catch("system"),
  palette: oneOf(
    palettes.map((palette) => palette.id),
    palettes[0].id,
  ),
  /** The system's accent by default, followed as it changes. */
  accent: oneOf(accentChoices, systemAccent),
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
  conversationBackground: z.enum(["plain", "gradient"]).catch("plain"),
});

export type Look = z.infer<typeof lookSchema>;
/** The look's fields, to compare one look with another. */
export const lookFields = lookSchema.keyof().options;
export type Scheme = Look["scheme"];
export type Corners = Look["corners"];

const defaultLook = lookSchema.parse({});
export const look = persisted("appearance", defaultLook, lookSchema);

// One field each, so a reader reruns for its own field only.
const background = computed(() => look().conversationBackground);
const leading = computed(() => look().leading);

export const conversationBackground = () => background() === "gradient" && !cells
  ? `radial-gradient(ellipse at top, ${eased(token("primary"), 0x18 / 255, 0, 0, 70)})`
  : undefined;

/** A class, not a token: a multiple of the size grows with the system's text size, a length in points would not. */
export const proseLeading = () => (leading() === "compact" ? "leading-normal" : "leading-relaxed");
/** A line of prose in points: the size Appearance sets times the leading's multiple (Tailwind's `leading-normal` 1.5, `leading-relaxed` 1.625). */
export const proseLine = () => token("text-prose") * (leading() === "compact" ? 1.5 : 1.625);
export const proseText = () => `text-(length:--text-prose) ${proseLeading()}`;

export const setLook = (change: Partial<Look>) => look.update((was) => ({ ...was, ...change }));

export const resetLook = () => look.set(defaultLook);
