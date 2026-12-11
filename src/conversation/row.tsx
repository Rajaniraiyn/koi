// The one line of the transcript: a call, a thought, a plan, a group of steps, an agent, a reply's agents. Every one is
// the same row, so the same thing looks and behaves the same whatever surrounds it:
// - a fixed icon slot (a spinner while it runs, the destructive ink when it failed), then the title, then one quiet
//   status (time, an exit code, a word only when something is not as expected), then what it changed (`trailing`);
// - one disclosure: a press anywhere on the row, the chevron after it, `expanded` for screen readers; what opens is
//   built the first time it opens. `nest` hangs what opens on a hairline under the icon, its rows' icons at this title;
//   else it sits under the title;
// - `link`: the part of the title that names something the panels can show (a file), which a press opens there: a link span of the
//   title's own text (nsh #5432: the innermost pressable wins, so no button inside the row's button);
// - `onPress` instead of a disclosure: the row opens something (a plan in its panel).
// Height is the scale's `row` (a pointer's dense row, a finger's target).
import { cleanup, computed, Text, token, View } from "nsh";
import { Button as Pressable, Collapsible } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Glyph, Icon } from "../ui/glyph";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, row } from "../ui/scale";
import { intentDelay } from "../ui/row";
import { Shimmer } from "../ui/shimmer";
import { Spinner } from "../ui/spinner";
import { focusRing, hover, press } from "../ui/states";
import { avatarSize } from "./agent-stack";
import { reveals } from "./disclosure";
import * as icon from "../ui/icon";
import { type } from "../ui/type";

/** What a status says: news (muted), something the user must see to (warn), a failure (destructive). */
export type Tone = "muted" | "warn" | "danger";
const toneInk: Record<Tone, string> = { muted: "text-muted-foreground", warn: "text-warn", danger: "text-destructive" };

/** The row's gap between its icon slot and its title (`gap-2`). */
const gap = 8;

/** Where a row's title starts from the row's start: what sits under a title (its error, its content) starts here. */
export const titleInset = () => ({ paddingStart: token("icon-sm") + gap });

/** Where an opened row's content starts: under its title (`title`), or on a hairline down the middle of its icon slot,
 * its own rows' icons where this row's title starts (`nest`); `flat` keeps the indent a nested row already has (past
 * the deepest level). Read from the icon's size and the row's gap, so the spines hold at every size. */
const under = {
  title: () => ({ class: "", style: titleInset() }),
  nest: () => {
    const half = (token("icon-sm") - token("hairline")) / 2;
    return { class: "border-s-(length:--hairline) border-border", style: { marginStart: half, paddingStart: half + gap } };
  },
  flat: () => ({ class: "", style: {} }),
  /** `nest` for a row led by an agent's circle (`mark`), the hairline down the middle of that circle. */
  avatar: () => {
    const half = (avatarSize() - token("hairline")) / 2;
    return { class: "border-s-(length:--hairline) border-border", style: { marginStart: half, paddingStart: half + gap } };
  },
};

export function Row(props: {
  icon: string;
  /** Drawn in the icon slot instead of `icon`, and kept while the row runs (an agent's harness, `agent-stack.tsx`): the
   * slot takes its width, and the title's shimmer and the status's count say it runs. */
  mark?: JSX.Element;
  title: string;
  /** A command: set in the code face. */
  mono?: boolean;
  status?: string;
  tone?: Tone;
  /** The mark's tone when it differs from the status's (a group whose one failure is its rows' to show). */
  markTone?: Tone;
  running?: boolean;
  trailing?: JSX.Element;
  /** What the row opens to, made when it first opens. */
  detail?: () => JSX.Element;
  open?: boolean;
  onToggle?: () => void;
  /** Pressing the row opens something elsewhere; it has no disclosure. */
  onPress?: () => void;
  /** The end of the title that a press opens in a panel (a file's path). */
  link?: { text: string; label: string; onPress: () => void };
  /** How what opens sits: under the title (`title`, the default), on a hairline (`nest`), or flush (`flat`). */
  indent?: keyof typeof under;
  label?: string;
  description?: string;
  /** Its name and status are announced as they change (a reply's agents). */
  announce?: boolean;
  menu?: { items: MenuAction[]; onSelect: (id: string) => void };
  /** A press looks near: the pointer rests on the line (`intentDelay`) or the keyboard focus reaches it (an agent's run is
   * followed ahead of the press, `agents-row.tsx`). */
  onIntent?: () => void;
}) {
  let resting: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(resting));
  const expandable = () => !!props.detail && !props.onPress;
  const open = () => !!props.open && expandable();
  // Built the first time it opens, then kept, so closing plays its reveal and a closed row holds nothing.
  const built = computed<boolean>((was) => was || open());
  /** The title up to its link, the space before the link kept. */
  const titleText = () => (props.link && props.title.endsWith(props.link.text) ? props.title.slice(0, -props.link.text.length) : props.title);
  const titleClass = () => `line-clamp-1 min-w-0 shrink ${props.mono ? `font-mono ${type.meta}` : type.body} text-muted-foreground ${hover("group-hover:text-foreground")} group-disabled:text-muted-foreground`;
  const pressable = () => (
    <Pressable
      onPress={() => (props.onPress ? props.onPress() : props.onToggle?.())}
      disabled={!expandable() && !props.onPress}
      onMouseEnter={props.onIntent && (() => (clearTimeout(resting), (resting = setTimeout(() => props.onIntent?.(), intentDelay))))}
      onMouseLeave={props.onIntent && (() => clearTimeout(resting))}
      accessibilityLabel={props.label ?? props.title}
      accessibilityDescription={props.description}
      accessibilityLiveRegion={props.announce ? "polite" : undefined}
      accessibilityState={expandable() ? { expanded: open() } : undefined}
      class={`group ${row} -mx-1.5 flex-row items-center gap-2 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
    >
      <If
        when={props.mark}
        else={
          <View style={{ width: iconSize.inline, height: iconSize.inline }} class="shrink-0 items-center justify-center">
            <If when={!props.running} else={<Spinner size={iconSize.inline} />}>
              <Icon icon={props.icon} size={iconSize.inline} class={(props.markTone ?? props.tone) === "danger" ? "text-destructive" : "text-muted-foreground"} />
            </If>
          </View>
        }
      >
        {(mark) => mark()}
      </If>
      {/* The title is one line of text; a file's path at its end is a link span in it, not a button inside this one (the
          innermost pressable wins, and a span is exposed as a link where a button's content is not). It is cut at its end
          first, so the verb stays whole. */}
      <Shimmer live={!!props.running} class="min-w-0 shrink">
        <Text class={titleClass()}>
          {titleText()}
          <If when={props.link}>
            {(link) => (
              <Text role="link" accessibilityLabel={link().label} onPress={link().onPress} class={hover("hover:text-foreground hover:underline")}>
                {link().text}
              </Text>
            )}
          </If>
        </Text>
      </Shimmer>
      {/* Steady digits: a running status counts its seconds, and what follows it stays put. Whole unless it would take
          more than half the row (an agent's place and time in a narrow pane). */}
      <If when={props.status}>{(status) => <Text class={`line-clamp-1 max-w-[50%] shrink-0 ${type.meta} tabular-nums ${toneInk[props.tone ?? "muted"]}`}>{status()}</Text>}</If>
      {props.trailing}
      <If when={expandable()}>
        <Glyph icon={open() ? icon.chevronDown : icon.chevronRight} role="mark" class="shrink-0 text-muted-foreground" />
      </If>
    </Pressable>
  );
  // The keyboard focus reaching the line is as near a press as a pointer resting on it.
  const line = () => (props.onIntent ? <View onFocusIn={() => props.onIntent?.()}>{pressable()}</View> : pressable());
  return (
    <Collapsible
      reveal={reveals()}
      open={open()}
      content={<If when={built()}><View class={`gap-2 pt-1 pb-2 ${under[props.indent ?? "title"]().class}`} style={under[props.indent ?? "title"]().style}>{props.detail?.()}</View></If>}
    >
      <If when={props.menu} else={line()}>
        {(menu) => <ContextMenu items={menu().items} onSelect={menu().onSelect}>{line()}</ContextMenu>}
      </If>
    </Collapsible>
  );
}
