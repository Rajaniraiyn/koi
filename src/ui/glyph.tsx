// A terminal draws no icons: the ones that carry meaning (an action's, a
// chevron, a check) are drawn as its characters instead. `glyph(icon)` is the
// character for an icon in a terminal (undefined elsewhere, or for an icon with
// none); `Glyph` draws one or the other, and `Dot` a dot or its character.
import { Text, View } from "nsh";
import { Icon } from "nsh-icon";
import { Check, ChevronDown, ChevronRight, CircleAlert, CircleX, Ellipsis, PanelLeft, PanelLeftOpen, Plus, Settings, SquarePen, X } from "nsh-icon-lucide";
import { terminal } from "../lib/platform";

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

/** `icon` as a terminal's character, in a terminal; elsewhere (or for an icon without one) undefined. */
export const glyph = (icon: string) => (terminal ? glyphs[icon] : undefined);

/** An icon, or in a terminal its character, in the same color class. */
export const Glyph = (props: { icon: string; size?: number; class?: string; label?: string }) => (
  <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={props.size} label={props.label} class={props.class} />}>
    {(character) => <Text accessibilityLabel={props.label} class={props.class}>{character()}</Text>}
  </If>
);

/** A small dot in `tone` (a theme color's name), or in a terminal its character, ●. */
export const Dot = (props: { tone: string; label?: string }) =>
  terminal ? <Text accessibilityLabel={props.label} class={`text-${props.tone}`}>●</Text> : <View accessibilityLabel={props.label} class={`size-2 rounded-full bg-${props.tone}`} />;
