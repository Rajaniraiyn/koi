// A button that is an icon (Lucide's, through nsh-icon), named for screen
// readers and, on the desktops, in a tooltip with its shortcut as the system
// writes it. `small` fits inside a sidebar row. A terminal draws no icons: it
// draws the key actions' glyphs (New session's +, the sidebar's, Settings',
// a menu's, Close's) and the others' names, so the square only sets the least width.
import { keymap, platform, Text } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { Icon } from "nsh-icon";
import { Ellipsis, PanelLeft, PanelLeftOpen, Plus, Settings, SquarePen, X } from "nsh-icon-lucide";
import { control, iconSize, tiny } from "./scale";

/** The app's tooltip: a control's name and, when it has one, its shortcut. */
export const Tip = (props: { label: string; shortcut?: string }) => (
  <Tooltip class="flex-row gap-2 rounded-md border border-border bg-popover px-2 py-1 shadow-sm">
    <Text class="text-xs text-popover-foreground">{props.label}</Text>
    <If when={props.shortcut}>{(shortcut) => <Text class="text-xs text-faint">{keymap.label(shortcut())}</Text>}</If>
  </Tooltip>
);

/** The key actions' icons as a terminal's glyphs. */
const glyphs: Record<string, string> = { [Plus]: "+", [SquarePen]: "+", [PanelLeft]: "☰", [PanelLeftOpen]: "☰", [Settings]: "⚙", [Ellipsis]: "⋯", [X]: "✕" };
const glyphOf = (icon: string) => (platform.idiom === "terminal" ? glyphs[icon] : undefined);

export const IconButton = (props: { icon: string; label: string; onPress: () => void; shortcut?: string; small?: boolean; class?: string }) => (
  <Button
    onPress={props.onPress}
    accessibilityLabel={props.label}
    hitSlop={props.small ? 4 : undefined}
    tooltip={<Tip label={props.label} shortcut={props.shortcut} />}
    class={`group ${props.small ? `${tiny} rounded-md` : `${control} rounded-(--radius-control)`} items-center justify-center hover:bg-hover active:bg-selected focus-visible:bg-hover ${props.class ?? ""}`}
  >
    <If when={glyphOf(props.icon)} else={<Icon icon={props.icon} size={props.small ? iconSize.small : iconSize.base} class="text-muted-foreground group-hover:text-foreground" />}>
      {(glyph) => <Text class="text-muted-foreground group-hover:text-foreground">{glyph()}</Text>}
    </If>
  </Button>
);
