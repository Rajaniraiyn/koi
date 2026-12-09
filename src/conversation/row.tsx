import { Text, View } from "nsh";
import { Button as Pressable, Collapsible, HoverCard } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Glyph, Icon } from "../ui/glyph";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, overlay, smallHeight } from "../ui/scale";
import { Shimmer } from "../ui/shimmer";
import { Spinner } from "../ui/spinner";
import { hover as hovers } from "../lib/input";
import { material } from "../ui/material";
import { focusRing, hover, press } from "../ui/states";
import * as icon from "../ui/icon";

const statusTone = { failed: "text-destructive", waiting: "text-warn", none: "text-muted-foreground" };
/** The popup of a hover card: a popover's material, as wide as a card reads. The card is a pointer's preview of what a
 * press (or Return) on its trigger opens, so touch and keyboard have their way in without it. */
export const cardLook = () => ({ popupClass: `max-w-md gap-2 rounded-(--radius) p-3 ${material("popover").class}`, popupStyle: material("popover").style });

/** A timeline line. `trailing` follows the status; `card` is the hover card (pointer devices); `menu` the context menu. */
export function Row(props: {
  icon: string;
  title: string;
  mono?: boolean;
  status?: string;
  failed?: boolean;
  waiting?: boolean;
  running?: boolean;
  trailing?: JSX.Element;
  detail?: JSX.Element;
  actions?: () => JSX.Element;
  open?: boolean;
  onToggle?: () => void;
  card?: JSX.Element;
  menu?: { items: MenuAction[]; onSelect: (id: string) => void };
}) {
  // Failing outranks waiting.
  const tone = () => {
    if (props.failed) return statusTone.failed;
    return props.waiting ? statusTone.waiting : statusTone.none;
  };
  const line = () => (
    <Pressable
      onPress={() => props.onToggle?.()}
      disabled={!props.detail}
      accessibilityLabel={props.title}
      accessibilityState={props.detail ? { expanded: !!props.open } : undefined}
      class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-2 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
    >
      <If when={!props.running} else={<Spinner size={iconSize.inline} />}>
        <Icon icon={props.icon} size={iconSize.inline} class={props.failed ? "text-destructive" : "text-muted-foreground"} />
      </If>
      <Shimmer live={!!props.running} class="min-w-0 shrink">
        <Text class={`line-clamp-1 shrink ${props.mono ? "font-mono text-xs" : "text-sm"} text-muted-foreground ${hover("group-hover:text-foreground")} group-disabled:text-muted-foreground`}>{props.title}</Text>
      </Shimmer>
      {/* Steady digits: a subagent's status counts its seconds and steps as it runs, and the chevron after it stays put. */}
      <If when={props.status}>{(status) => <Text class={`text-xs tabular-nums ${tone()}`}>{status()}</Text>}</If>
      {props.trailing}
      <If when={props.detail}>
        <Glyph icon={props.open ? icon.chevronDown : icon.chevronRight} role="mark" class="text-muted-foreground" />
      </If>
    </Pressable>
  );
  const carded = () => (
    <If when={props.card && hovers()} else={line()}>
      <HoverCard trigger={line()} placement="bottom" align="start" offset={overlay.snug} margin={overlay.margin} {...cardLook()}>
        {props.card}
        {props.actions?.()}
      </HoverCard>
    </If>
  );
  return (
    <Collapsible reveal open={!!props.open && !!props.detail} content={<View class="gap-2 pt-1 pb-2 pl-6">{props.detail}{props.actions?.()}</View>}>
      <If when={props.menu} else={carded()}>
        {(menu) => <ContextMenu items={menu().items} onSelect={menu().onSelect}>{carded()}</ContextMenu>}
      </If>
    </Collapsible>
  );
}
