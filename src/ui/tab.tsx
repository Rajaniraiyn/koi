// A pane group's tab, on its rail on the window's ground. One look for every group (the center's, a dock's, the compact
// strip's): as tall as a small control, its name one line in the controls' type that truncates (the whole of it in the
// tooltip), its close button always laid out at its end so the tab never changes width, shown on the active tab and
// under the pointer, and always with a finger; a middle click closes it too. The active tab wears the island's surface,
// so it reads as the top of the card under it, and its corners nest in the card's: `tabGap` in from its side, the
// card's radius less that. Nothing on it moves: switching tabs is the rail's most frequent act, by click or by key, so the
// selection lands at once, and a hover's wash too, as the desktops' own tab bars do.
import { Text, token, View } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { cells } from "../lib/traits";
import { Tip } from "./button";
import { Icon } from "./glyph";
import { concentric, iconSize, slopFor, small, tiny } from "./scale";
import { focusRing, hover as hovering, press } from "./states";
import { inactive, islands } from "./title-bar";
import { type } from "./type";
import * as icon from "./icon";

/** Between two tabs on a rail, and from the rail's ends to its first tab and its last control: one room. */
export const tabGap = 4;
/** On an island's rail, nested in the island's corner `tabGap` in; flush, a control's. */
export const tabRadius = () => (islands() ? concentric(token("radius-pane"), tabGap) : token("radius-control"));
/** The close button's room from the tab's end (and, centered, its top and bottom), for its corners to nest in the tab's. */
const closeInset = () => (token("control-sm") - token("control-xs")) / 2;

/** The tab's edge (the OS's hairline), inside which its padding lies. */
const border = () => token("hairline");

/** A tab's name and mark, without its frame. On a rail they follow the tab's selection (the dock area's tab is the
 * `group`, `aria-selected` on the active one, which outranks hover); `active` draws them selected outside a rail (the
 * drag preview). */
export const TabLabel = (props: { title: string; icon: string; active?: boolean; class?: string }) => (
  <>
    <If when={!cells}>
      <View class={`size-(--icon-sm) items-center justify-center ${props.class ?? ""}`}>
        <Icon icon={props.icon} size={iconSize.inline} class={props.active ? "text-foreground" : "text-muted-foreground group-aria-selected:text-foreground"} />
      </View>
    </If>
    <Text
      class={`line-clamp-1 max-w-40 shrink ${type.label} font-medium ${props.class ?? ""} ${
        props.active ? "text-foreground" : `text-muted-foreground ${hovering("group-hover:text-foreground")} group-aria-selected:text-foreground`
      }`}
    >
      {props.title}
    </Text>
  </>
);

export function Tab(props: { title: string; icon: string; closable: boolean; onClose: () => void; detail?: string; preview?: (trigger: JSX.Element) => JSX.Element }) {
  // A rail is the window's chrome: where the OS dims an inactive window's bars, its names dim with them, not its tabs.
  const dim = inactive("bar");
  const trigger = () => (
    <View
      testID="tab"
      onMouseUp={(event) => event.button === "middle" && props.closable && props.onClose()}
      tooltip={props.preview ? undefined : <Tip label={props.title} detail={props.detail} />}
      // The mark's side reads heavier than the name's end, so the name's end keeps a little more room (2.5 to 2).
      class={`${small} min-w-24 flex-row items-center gap-1.5 border-(length:--hairline) border-transparent pl-2 ${props.closable ? "" : "pr-2.5"} ${hovering(
        "group-hover:bg-hover",
      )} group-aria-selected:border-line group-aria-selected:bg-background group-aria-selected:shadow-xs`}
      style={{ borderRadius: tabRadius(), paddingRight: props.closable ? closeInset() - border() : undefined }}
    >
      <TabLabel title={props.title} icon={props.icon} class={dim()} />
      <If when={props.closable}>
        {/* Laid out always; seen on the active tab, under the pointer and with the keyboard's focus (a finger sees it always). */}
        <Button
          onPress={props.onClose}
          accessibilityLabel={`Close ${props.title}`}
          hitSlop={slopFor("control-xs") || undefined}
          tooltip={<Tip label={`Close ${props.title}`} />}
          android={{ ripple: { ...press.ripple().ripple, borderless: true } }}
          class={`group/close ${tiny} items-center justify-center ${hovering("hover:bg-hover")} ${press.tap()} ${focusRing} ${hovering(
            "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-aria-selected:opacity-100",
          )}`}
          style={{ borderRadius: concentric(tabRadius(), closeInset()) }}
        >
          <Icon icon={icon.close} size={iconSize.inline} class={`text-muted-foreground ${hovering("group-hover/close:text-foreground")}`} />
        </Button>
      </If>
    </View>
  );
  return props.preview ? props.preview(trigger()) : trigger();
}
