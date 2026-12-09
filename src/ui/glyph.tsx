// Every icon Koi draws goes through `Icon` here, so the role's size (`iconSize`) is corrected once for how big each
// drawing looks (its optical size), and a selected control's icon takes its selected drawing.
import { Text, View } from "nsh";
import { Icon as Drawn } from "nsh-icon";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, Brain, Check, Circle, CircleAlert, CircleCheck, CircleDot, CircleX, Clock, Copy, Cpu, Globe, Info, ListChecks, Palette, Plus, Sparkles, X } from "nsh-icon-lucide";
import { cells } from "../lib/traits";
import { cellOf, selectedOf } from "./icon-sets/draw";
import { Claude, OpenAI, OpenCode } from "./icons";
import { iconSize, type IconRole } from "./scale";

/**
 * Optical sizes: what each drawing is scaled by so that icons of one role read as one size, measured as ink (the drawn
 * bounding box and its coverage at 24 units). Material Symbols (opsz 20) and Fluent (20) put a circle's ink at
 * 19.2-19.6 of 24 and balance their squares, circles and open marks by their own keylines, so they stand as drawn.
 * Lucide keeps keylines of its own (a square's ink 20 of 24, a circle's 22, an arrow's 16): its full circles and dense
 * full-bleed drawings (ink 22, closed) read larger than the squares beside them, 0.92-0.94; its open, thin drawings (a
 * plus, a cross, an arrow: ink 14-16 of open lines) read smaller, 1.04-1.1; its chevrons and ellipsis are marks by
 * design and stay as drawn. Brand marks are solid and bleed to the box's edge (ink 24, a fifth of the box filled where
 * the sets' lines fill a tenth), so they read a size up: drawn at 0.84. Unlisted drawings are 1.
 */
const optical = new Map<string, number>([
  [Claude, 0.84],
  [OpenAI, 0.84],
  [OpenCode, 0.84],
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
  [ListChecks, 1.04],
]);

/** The scales the table uses, for checks that measure drawn icons against their roles. */
export const opticalScales: readonly number[] = [1, ...new Set(optical.values())];

/** The drawn size of `icon` at a role's `size`. */
const opticalSize = (icon: string, size: number) => size * (optical.get(icon) ?? 1);

/** `nsh-icon`'s icon at its optical size, its lines the set's own (Lucide's and Koi's own marks' 2 of 24): use it, not
 * nsh-icon's. `selected`: its control is selected (the current page, a toggle that is on), so it shows its selected
 * drawing (`selectedOf`). */
export const Icon = (props: { icon: string; size?: number; label?: string; class?: string; selected?: boolean }) => {
  const drawing = () => (props.selected ? selectedOf(props.icon) : props.icon);
  return <Drawn icon={drawing()} size={opticalSize(drawing(), props.size ?? iconSize.inline)} label={props.label} class={props.class} />;
};

/** A terminal draws no icons: this is the character for `icon`, undefined elsewhere or when it has none. */
export const glyph = (icon: string) => (cells ? cellOf(icon) : undefined);

/** An icon by role (`iconSize`: `mark`, `inline`, `control`, `bar`, `hero`), inline by default; a terminal's character. */
export const Glyph = (props: { icon: string; role?: IconRole; class?: string; label?: string }) => (
  <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={iconSize[props.role ?? "inline"]} label={props.label} class={props.class} />}>
    {(character) => <Text accessibilityLabel={props.label} class={props.class}>{character()}</Text>}
  </If>
);

export const Dot = (props: { tone: string; label?: string }) =>
  cells ? <Text accessibilityLabel={props.label} class={`text-${props.tone}`}>●</Text> : <View accessibilityLabel={props.label} class={`size-2 rounded-full bg-${props.tone}`} />;
