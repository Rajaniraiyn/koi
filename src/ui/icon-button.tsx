// A button that is an icon (Lucide's, through nsh-icon), named for screen
// readers and, on the desktops, in a tooltip with its shortcut as the system
// writes it. `small` fits inside a sidebar row. A terminal draws no icons: it
// draws the key actions' glyphs (New session's +, the sidebar's, Settings',
// a menu's, Close's: `glyph.tsx`) and the others' names, so the square only sets the least width.
import { keymap, Text, View } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { Icon } from "nsh-icon";
import { focusRing } from "./focus-ring";
import { glyph } from "./glyph";
import { control, iconSize, tiny } from "./scale";

/** The app's tooltip: a control's name and, when it has one, its shortcut; `detail` under them says what the choice shown does. */
export const Tip = (props: { label: string; shortcut?: string; detail?: string }) => (
  <Tooltip class="max-w-72 gap-0.5 rounded-(--radius-control) border border-border bg-popover px-2 py-1 shadow-sm">
    <View class="flex-row gap-2">
      <Text class="shrink text-xs text-popover-foreground">{props.label}</Text>
      <If when={props.shortcut}>{(shortcut) => <Text class="text-xs text-faint">{keymap.label(shortcut())}</Text>}</If>
    </View>
    <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
  </Tooltip>
);

export const IconButton = (props: { icon: string; label: string; onPress: () => void; shortcut?: string; small?: boolean; class?: string }) => (
  <Button
    onPress={props.onPress}
    accessibilityLabel={props.label}
    hitSlop={props.small ? 4 : undefined}
    tooltip={<Tip label={props.label} shortcut={props.shortcut} />}
    class={`group ${props.small ? `${tiny} rounded-(--radius-control)` : `${control} rounded-(--radius-control)`} items-center justify-center hover:bg-hover active:bg-selected ${focusRing} ${props.class ?? ""}`}
  >
    <If when={glyph(props.icon)} else={<Icon icon={props.icon} size={props.small ? iconSize.small : iconSize.base} class="text-muted-foreground group-hover:text-foreground" />}>
      {(character) => <Text class="text-muted-foreground group-hover:text-foreground">{character()}</Text>}
    </If>
  </Button>
);
