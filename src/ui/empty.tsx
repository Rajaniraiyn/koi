// What a page or panel says when it has nothing to show: a picture, a title, a line of detail and what to do next.
// `panel` fills a panel's room, centered; `hero` is a pane's welcome, a headline over actions in a row.
import { Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "./glyph";
import { iconSize } from "./scale";
import { type } from "./type";

type EmptyProps = { icon?: string; title: string; detail?: string; size?: "panel" | "hero"; /** A line under the actions. */ note?: string; children?: JSX.Element };

export function Empty(props: EmptyProps) {
  return (
    <If
      when={props.size === "hero"}
      else={
        <View class="flex-1 items-center justify-center gap-(--space-gap) p-(--space-inset)">
          <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.hero} class="text-faint" />}</If>
          <Text class={`text-center ${type.label} font-medium text-foreground`}>{props.title}</Text>
          <If when={props.detail}>{(detail) => <Text class={`text-center ${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
          {props.children}
        </View>
      }
    >
      <View class="flex-1">
        {/* One hero picture, a headline and a line of detail over the actions: no tile, no stacked margins. */}
        <View class="m-auto w-full max-w-md items-center px-(--space-section) pb-(--space-section)">
          <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.hero} class="mb-(--space-gap) text-faint" />}</If>
          <Text role="header" class={`text-center ${type.headline} font-semibold tracking-tight text-foreground`}>{props.title}</Text>
          <If when={props.detail}>{(detail) => <Text class={`mt-1 text-center ${type.body} text-muted-foreground`}>{detail()}</Text>}</If>
          <View class="mt-(--space-section) flex-row flex-wrap justify-center gap-(--space-gap)">{props.children}</View>
          <If when={props.note}>{(note) => <Text class={`mt-(--space-section) text-center ${type.meta} text-faint`}>{note()}</Text>}</If>
        </View>
      </View>
    </If>
  );
}
