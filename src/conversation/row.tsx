// One line of the timeline: an icon (a turning ring while it runs), a title, and
// what opening it shows; one that opens is lit under the pointer. On the desktops,
// resting on it shows a hover card; a context menu (the system's: right-click,
// long press) has the same actions. A touch screen's press opens the row.
import { Text, View } from "nsh";
import { Button as Pressable, Collapsible, HoverCard } from "nsh/base";
import { Icon } from "nsh-icon";
import { ChevronDown, ChevronRight } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, smallHeight } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { pointer } from "../lib/platform";

/** The status's color: a failure's, one waiting on the user's (the sidebar's mark for it), else muted. */
const statusTone = { failed: "text-destructive", waiting: "text-warn", none: "text-muted-foreground" };
/** A hover card's look: the app's popover surface. */
export const cardClass = "max-w-[28rem] gap-2 rounded-(--radius) border border-border bg-popover p-3 shadow-lg";

/**
 * One line of the timeline: an icon (a turning ring while it runs), a title, and what opening it shows; one that opens
 * is lit under the pointer. `trailing`: after its status (a change's counts); `card`: what resting on it shows, on the
 * desktops (a touch screen's press opens the row); `menu`: its context menu's actions.
 */
export function Row(props: {
  icon: string;
  title: string;
  mono?: boolean;
  status?: string | null;
  failed?: boolean;
  waiting?: boolean;
  running?: boolean;
  trailing?: JSX.Element;
  detail?: JSX.Element;
  open?: boolean;
  onToggle?: () => void;
  card?: JSX.Element;
  menu?: { items: MenuAction[]; onSelect: (id: string) => void };
}) {
  const tone = () => statusTone[props.failed ? "failed" : props.waiting ? "waiting" : "none"];
  const line = () => (
    <Pressable
      onPress={() => props.onToggle?.()}
      disabled={!props.detail}
      accessibilityLabel={props.title}
      class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-2 rounded-(--radius-control) px-1.5 ${props.detail ? `hover:bg-hover active:bg-selected ${focusRing}` : ""}`}
    >
      <If when={!props.running} else={<Spinner size={iconSize.small} />}>
        <Icon icon={props.icon} size={iconSize.small} class={props.failed ? "text-destructive" : "text-muted-foreground"} />
      </If>
      <Text class={`line-clamp-1 shrink ${props.mono ? "font-mono text-xs" : "text-sm"} text-muted-foreground ${props.detail ? "group-hover:text-foreground" : ""}`}>{props.title}</Text>
      <If when={props.status}>{(status) => <Text class={`text-xs ${tone()}`}>{status()}</Text>}</If>
      {props.trailing}
      <If when={props.detail}>
        <Glyph icon={props.open ? ChevronDown : ChevronRight} size={iconSize.tiny} class="text-muted-foreground" />
      </If>
    </Pressable>
  );
  const carded = () => (props.card && pointer ? <HoverCard trigger={line()} placement="bottom" align="start" offset={4} margin={8} popupClass={cardClass}>{props.card}</HoverCard> : line());
  return (
    <Collapsible reveal open={!!props.open && !!props.detail} content={<View class="gap-2 pt-1 pb-2 pl-6">{props.detail}</View>}>
      <If when={props.menu} else={carded()}>
        {(menu) => <ContextMenu items={menu().items} onSelect={menu().onSelect}>{carded()}</ContextMenu>}
      </If>
    </Collapsible>
  );
}
