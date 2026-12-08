// Every icon Koi draws goes through `Icon` here, so the role's size (`iconSize`) is corrected once for how big each
// drawing looks (its optical size) and its lines keep one weight at every size.
import { colorScheme, Text, View } from "nsh";
import { Icon as Drawn } from "nsh-icon";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleX,
  Clock,
  Copy,
  Cpu,
  Ellipsis,
  Globe,
  Info,
  ListChecks,
  PanelLeft,
  PanelLeftOpen,
  Palette,
  Plus,
  Settings,
  Settings2,
  Sparkles,
  SquarePen,
  Terminal,
  X,
} from "nsh-icon-lucide";
import { cells } from "../lib/traits";
import { Claude, OpenAI, OpenCode, OpenCodeOnDark } from "./icons";
import { iconSize, type IconRole } from "./scale";

/**
 * Optical sizes: what each drawing is scaled by so that icons of one role read as one size. Measured as ink (the
 * drawn bounding box and its coverage at 24 units, `/tmp/claude-1000/sweep/calibration.md`); Lucide keeps its own
 * keylines (a square's ink 20 of 24, a circle's 22, an arrow's 16), so most of it stands as drawn:
 * - brand marks are solid and bleed to the box's edge (ink 24, a fifth of the box filled where Lucide's lines fill a
 *   tenth), so they read a size up: drawn at 0.84;
 * - full circles and dense full-bleed drawings (ink 22, closed) read larger than the squares beside them: 0.92-0.94;
 * - open, thin drawings (a plus, a cross, an arrow: ink 14-16 of open lines; the sliders' 18) read smaller: 1.04-1.1.
 * Chevrons and the ellipsis are marks by design and stay as drawn. Unlisted icons are 1.
 */
const optical = new Map<string, number>([
  [Claude, 0.84],
  [OpenAI, 0.84],
  [Circle, 0.94],
  [CircleAlert, 0.94],
  [CircleCheck, 0.94],
  [CircleDot, 0.94],
  [CircleX, 0.94],
  [Clock, 0.94],
  [Info, 0.94],
  [Ban, 0.94],
  [Globe, 0.92],
  [Palette, 0.94],
  [Brain, 0.92],
  [Cpu, 0.92],
  [Copy, 0.94],
  [Sparkles, 0.94],
  [Plus, 1.1],
  [X, 1.1],
  [ArrowUp, 1.06],
  [ArrowDown, 1.06],
  [ArrowLeft, 1.06],
  [ArrowRight, 1.06],
  [Check, 1.04],
  [Settings2, 1.1],
  [ListChecks, 1.04],
  [Terminal, 1.04],
]);

/** The scales the table uses, for checks that measure drawn icons against their roles. */
export const opticalScales: readonly number[] = [1, ...new Set(optical.values())];

/** The drawn size of `icon` at a role's `size`. */
const opticalSize = (icon: string, size: number) => size * (optical.get(icon) ?? 1);

/**
 * One line weight at every size, as a stroked set draws its lines in its own 24 units (Lucide's 2): the weight grows
 * slower than the icon, about 1.3pt at 16, 1.5 at 20 and 1.7 at 24 (Material Symbols' and Claude's app's weights at
 * those sizes), where a fixed 2 of 24 would draw 1.3pt at 16 and a heavy 2pt at 24. Kept within 1.25-2.25 units so a
 * small mark stays crisp and a hero picture stays light.
 */
const strokeFor = (size: number) => Math.min(2.25, Math.max(1.25, ((0.6 + 0.045 * size) * 24) / size));

/** `nsh-icon`'s icon at its optical size and line weight: use it, not nsh-icon's, so every icon gets both. */
export const Icon = (props: { icon: string; size?: number; strokeWidth?: number; label?: string; class?: string }) => {
  const size = () => opticalSize(props.icon, props.size ?? iconSize.inline);
  return <Drawn icon={props.icon === OpenCode && colorScheme() === "dark" ? OpenCodeOnDark : props.icon} size={size()} strokeWidth={props.strokeWidth ?? strokeFor(size())} label={props.label} class={props.class} />;
};

const glyphs: Record<string, string> = {
  [Plus]: "+",
  [SquarePen]: "+",
  [PanelLeft]: "☰",
  [PanelLeftOpen]: "☰",
  [Settings]: "⚙",
  [Ellipsis]: "⋯",
  [X]: "✕",
  [ChevronDown]: "▾",
  [ChevronRight]: "▸",
  [Check]: "✓",
  [CircleAlert]: "!",
  [CircleX]: "✕",
};

/** A terminal draws no icons: this is the character for `icon`, undefined elsewhere or when it has none. */
export const glyph = (icon: string) => (cells ? glyphs[icon] : undefined);

/** An icon by role (`iconSize`: `mark`, `inline`, `control`, `bar`, `hero`), inline by default; a terminal's character. */
export const Glyph = (props: { icon: string; role?: IconRole; class?: string; label?: string }) => (
  <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={iconSize[props.role ?? "inline"]} label={props.label} class={props.class} />}>
    {(character) => <Text accessibilityLabel={props.label} class={props.class}>{character()}</Text>}
  </If>
);

export const Dot = (props: { tone: string; label?: string }) =>
  cells ? <Text accessibilityLabel={props.label} class={`text-${props.tone}`}>●</Text> : <View accessibilityLabel={props.label} class={`size-2 rounded-full bg-${props.tone}`} />;
