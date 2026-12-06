// What the panels share: the bar at their top, a centered state in place of
// their content (loading, empty, failed), a choice of two views in the bar
// (Unified or Split, Preview or Source), their resize handles' grip, and
// Markdown as replies show it.
import { Text, View } from "nsh";
import { Toggle, ToggleGroup } from "nsh/base";
import { Icon } from "nsh-icon";
import type { JSX } from "nsh/jsx-runtime";
import { proseText } from "../settings/preferences";
import { focusRing } from "../ui/focus-ring";
import { iconSize, small } from "../ui/scale";

/** A panel's bar: a small row over a hairline, its title at the left and its buttons at the right. */
export const PanelBar = (props: { class?: string; children: JSX.Element }) => (
  <View class={`${small} flex-row items-center gap-2 border-b border-border pl-3 pr-1 ${props.class ?? ""}`}>{props.children}</View>
);

/** A centered state of a panel: what it shows instead of its content, and what can be done. */
export const State = (props: { icon?: string; title: string; detail?: string; children?: JSX.Element }) => (
  <View class="flex-1 items-center justify-center gap-2 p-6">
    <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.base * 1.5} class="text-faint" />}</If>
    <Text class="text-center text-sm font-medium text-foreground">{props.title}</Text>
    <If when={props.detail}>{(detail) => <Text class="text-center text-xs text-muted-foreground">{detail()}</Text>}</If>
    {props.children}
  </View>
);

/** A choice of views in a panel's bar, as a segmented control. */
export function Segmented<T>(props: { options: readonly { label: string; value: T }[]; value: T; onChange: (value: T) => void }) {
  return (
    <ToggleGroup axis="horizontal" class="flex-row rounded-(--radius-control) bg-muted p-0.5">
      <Each of={props.options} key={(option) => option.label}>
        {(option) => (
          <Toggle
            pressed={props.value === option().value}
            onChange={() => props.onChange(option().value)}
            class={`group rounded-(--radius-control) px-2 py-0.5 aria-pressed:bg-background ${focusRing}`}
          >
            <Text class="text-xs text-muted-foreground group-aria-pressed:text-foreground">{option().label}</Text>
          </Toggle>
        )}
      </Each>
    </ToggleGroup>
  );
}

/** A resize handle's grip (`handleThumbClass`): hidden on its hairline until the pointer is over it, longer while dragged. */
export const gripClass =
  "h-11 w-[3px] scale-y-0 rounded-full bg-muted-foreground opacity-0 transition duration-150 ease-out group-hover:scale-y-[0.45] group-hover:opacity-40 group-active:scale-y-100 group-active:opacity-80";

/** A failure's message, as a state's detail says it. */
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Markdown as replies show it: Appearance's reply size, code in quiet bordered boxes. */
export const prose = () => ({
  root: `${proseText()} text-foreground`,
  heading1: "text-xl font-semibold",
  heading2: "text-lg font-semibold",
  heading3: "text-base font-semibold",
  code: "rounded-sm bg-muted px-1 font-mono text-xs",
  codeBlock: "overflow-hidden rounded-lg border border-border bg-card",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
});
