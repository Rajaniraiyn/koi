import { Text, token, View } from "nsh";
import { RotateCw } from "nsh-icon-lucide";
import { type WaitPhase } from "../app/feedback";
import { Button } from "../ui/button";
import { Icon } from "../ui/glyph";
import { Spinner } from "../ui/spinner";
import type { JSX } from "nsh/jsx-runtime";
import { proseText } from "../settings/preferences";
import { paced } from "../ui/motion";
import { buttonHeight, concentric, iconSize, small } from "../ui/scale";
import { type } from "../ui/type";

export const PanelBar = (props: { class?: string; children: JSX.Element }) => (
  <View class={`${small} flex-row items-center gap-2 border-b-(length:--hairline) border-border pl-3 pr-1 ${props.class ?? ""}`}>{props.children}</View>
);

/**
 * A field in a panel's bar (a page's address, a filter), as browsers' address bars are: a pill of the field's color
 * as tall as the bar's controls, `icon` at its start, the input (`barInput`'s look: the reading size, which the OS
 * family sets, a phone's larger), and `trailing` (Reload, a spinner) inside its end. The ring shows while it has the focus.
 * Its bar sits at the top of the panel's island, the field `fieldInset` from the island's edge (the island's border and
 * the bar's `p-1`): its corners nest in the island's rather than a pill's round ends sitting in its corner.
 */
const fieldInset = 1 + 4;
export const BarField = (props: { icon: string; trailing?: JSX.Element; children: JSX.Element }) => (
  <View
    class={`${small} min-w-0 flex-1 flex-row items-center gap-1.5 border-(length:--hairline) border-transparent bg-field pl-2.5 pr-0.5 focus-within:border-ring`}
    style={{ borderRadius: concentric(token("radius-pane"), fieldInset) }}
  >
    <Icon icon={props.icon} size={iconSize.inline} class="text-faint" />
    {props.children}
    {props.trailing}
  </View>
);
export const barInput = `h-full min-w-0 flex-1 bg-transparent pr-2 ${type.body} text-foreground placeholder:text-faint`;

export const State = (props: { icon?: string; title: string; detail?: string; children?: JSX.Element }) => (
  <View class="flex-1 items-center justify-center gap-(--space-gap) p-(--space-inset)">
    <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.hero} class="text-faint" />}</If>
    <Text class={`text-center ${type.label} font-medium text-foreground`}>{props.title}</Text>
    <If when={props.detail}>{(detail) => <Text class={`text-center ${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
    {props.children}
  </View>
);

/**
 * A panel's wait, by its phase (`waitPhase` in `src/app/feedback.ts`): nothing drawn while `quiet`, then `title` over a
 * spinner, fading in; from `slow` a line says so; once `late`, Try again (`onRetry`). Every part keeps its room from the
 * start (the slow line's and the button's are reserved, empty), so nothing moves as the wait grows, and it fills the
 * room the content takes, so nothing moves when that arrives.
 */
export function Waiting(props: { phase: WaitPhase; title: string; slow?: string; onRetry?: () => void }) {
  const drawn = () => props.phase !== "idle" && props.phase !== "quiet";
  const slow = () => props.phase === "slow" || props.phase === "late";
  return (
    <View
      accessibilityLabel={drawn() ? props.title : undefined}
      accessibilityState={{ busy: true }}
      class={`flex-1 items-center justify-center gap-(--space-gap) p-(--space-inset) transition-opacity ${paced.quick} ease-out motion-reduce:transition-none ${drawn() ? "opacity-100" : "opacity-0"}`}
    >
      <Spinner label={props.title} />
      <Text class={`text-center ${type.label} font-medium text-foreground`}>{props.title}</Text>
      <Text accessibilityLiveRegion="polite" class={`text-center ${type.meta} text-muted-foreground`}>{slow() ? (props.slow ?? "Taking longer than usual…") : " "}</Text>
      <View class={`${buttonHeight} items-center justify-center`}>
        <If when={props.phase === "late" ? props.onRetry : undefined}>{(retry) => <Button label="Try again" icon={RotateCw} onPress={retry()} />}</If>
      </View>
    </View>
  );
}

/** A resize handle's grip (`handleThumbClass`): hidden until hovered or reached by the keyboard (in the ring's color
 * then), longer while dragged. */
export const gripClass = `h-11 w-0.75 scale-y-0 rounded-full bg-muted-foreground opacity-0 transition ${paced.quick} ease-out motion-reduce:transition-none group-hover:scale-y-[0.45] group-hover:opacity-40 group-focus-visible:scale-y-100 group-focus-visible:bg-ring group-focus-visible:opacity-100 group-active:scale-y-100 group-active:opacity-80`;

/** Markdown classes matching replies, at Appearance's reply size. */
export const prose = () => ({
  root: `${proseText()} text-foreground`,
  heading1: "text-xl font-semibold",
  heading2: "text-lg font-semibold",
  heading3: "text-base font-semibold",
  code: "rounded-sm bg-muted px-1 font-mono text-xs",
  codeBlock: "overflow-hidden rounded-lg border-(length:--hairline) border-border bg-card",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
});
