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

/** A terminal draws no icons: this is the character for `icon`, undefined elsewhere or when it has none. */
export const glyph = (icon: string) => (terminal ? glyphs[icon] : undefined);

export const Glyph = (props: { icon: string; size?: number; class?: string; label?: string }) => (
  <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={props.size} label={props.label} class={props.class} />}>
    {(character) => <Text accessibilityLabel={props.label} class={props.class}>{character()}</Text>}
  </If>
);

export const Dot = (props: { tone: string; label?: string }) =>
  terminal ? <Text accessibilityLabel={props.label} class={`text-${props.tone}`}>●</Text> : <View accessibilityLabel={props.label} class={`size-2 rounded-full bg-${props.tone}`} />;
