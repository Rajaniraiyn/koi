// A button that is an icon (Lucide's, through nsh-icon), named for screen
// readers and, on the desktops, in a tooltip with its shortcut as the system
// writes it. `small` fits inside a sidebar row. A terminal draws its name in
// place of the icon, so the square only sets the least width.
import { keymap, Text } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { Icon } from "nsh-icon";
import { touch } from "../nav";

/** A toolbar control's least size: 32 points with a pointer, 44 on touch. */
export const controlSize = touch ? "h-11 min-w-11" : "h-8 min-w-8";

/** The app's tooltip: a control's name and, when it has one, its shortcut. */
export const Tip = (props: { label: string; shortcut?: string }) => (
  <Tooltip class="flex-row gap-2 rounded-md border border-border bg-popover px-2 py-1 shadow-sm">
    <Text class="text-xs text-popover-foreground">{props.label}</Text>
    <If when={props.shortcut}>{(shortcut) => <Text class="text-xs text-faint">{keymap.label(shortcut())}</Text>}</If>
  </Tooltip>
);

export const IconButton = (props: { icon: string; label: string; onPress: () => void; shortcut?: string; small?: boolean; class?: string }) => (
  <Button
    onPress={props.onPress}
    accessibilityLabel={props.label}
    hitSlop={props.small ? 4 : undefined}
    tooltip={<Tip label={props.label} shortcut={props.shortcut} />}
    class={`group ${props.small ? "h-6 min-w-6 rounded-md" : `${controlSize} rounded-(--radius-control)`} items-center justify-center hover:bg-hover active:bg-selected focus-visible:bg-hover ${props.class ?? ""}`}
  >
    <Icon icon={props.icon} size={props.small ? 14 : 16} class="text-muted-foreground group-hover:text-foreground" />
  </Button>
);
