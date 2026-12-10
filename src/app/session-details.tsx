// A session's details behind its title: its state, when it last changed, where it runs, and its usage and context
// (`SessionUsageOf`, the same pictures as its ⋯ menu's Session usage). One content for every way in:
// - The title in the dock's header (side by side) and in the stacked header (a phone, a narrow window) is a `Reveal`:
//   a resting pointer or a press opens it as an anchored card, a hand on the glass in a compact width as the bottom
//   sheet (`ui/surface.ts`), Enter and Space from the keyboard as the card.
// - The conversation's tab, whose press selects it, opens the same content for a resting pointer only (a hover card);
//   its header's title is the way in for every other input.
import { Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { HoverCard } from "nsh/base";
import type { Host } from "../host";
import type { SessionInfo } from "../host/sessions";
import { SessionUsageOf } from "../conversation/usage";
import { kindOf, kinds } from "../sidebar/machine";
import { isScratch, stateLabels, stateOf, targetName } from "../sidebar/model";
import { display } from "../theme/preferences";
import { fullTime } from "../ui/time";
import { Icon } from "../ui/glyph";
import { Surface } from "../ui/material";
import { Reveal } from "../ui/reveal";
import { iconSize, overlay } from "../ui/scale";
import { type } from "../ui/type";
import * as icon from "../ui/icon";

/** The popup's width: room for the token mix's donut beside its legend. */
const width = "w-80";

export function SessionDetails(props: { host: Host; session: SessionInfo; title: string }) {
  const scratch = () => isScratch(props.host, props.session.workspace);
  const kind = () => kindOf(props.host);
  const state = () => stateOf(props.host, props.session);
  return (
    <View accessibilityLabel="Session details" class="gap-3">
      <View class="gap-1.5">
        <Text class={`${type.body} font-semibold text-foreground`}>{props.title}</Text>
        {/* What the row's mark and age only hint at (a hover's tooltip there): the state in words and the exact time. */}
        <If when={state() !== "idle" ? stateLabels[state()] : undefined}>{(label) => <Text class={`${type.meta} text-foreground`}>{label()}</Text>}</If>
        <If when={display().times !== "off" && props.session.updated}>
          <Text class={`${type.meta} text-muted-foreground`}>{`Updated ${fullTime(props.session.updated)}`}</Text>
        </If>
        <View class="flex-row items-start gap-2">
          <Icon icon={scratch() ? icon.scratch : icon.folder} size={iconSize.inline} class="text-muted-foreground" />
          <Text class={`min-w-0 flex-1 ${type.meta} text-muted-foreground`}>{scratch() ? targetName({ host: props.host, path: props.session.workspace, scratch: true }) : props.session.workspace}</Text>
        </View>
        <View class="flex-row items-center gap-2">
          <Icon icon={kinds[kind()].icon} size={iconSize.inline} class="text-muted-foreground" />
          <Text class={`min-w-0 flex-1 ${type.meta} text-muted-foreground`}>{kind() === "this" ? "This machine" : props.host.name}</Text>
        </View>
      </View>
      <View class="gap-3 border-t-(length:--hairline) border-line pt-3">
        <SessionUsageOf host={props.host} session={props.session.id} />
      </View>
    </View>
  );
}

/** The session's details behind its title, for every input (`Reveal`). */
export function SessionPreview(props: { host: Host; session: SessionInfo; title: string; trigger: JSX.Element; class?: string }) {
  return (
    <Reveal label={props.title} width={width} class={props.class ?? "shrink"} trigger={props.trigger}>
      {() => <SessionDetails host={props.host} session={props.session} title={props.title} />}
    </Reveal>
  );
}

/** The same details for a pointer resting on the conversation's tab, where a press selects the tab and cannot also open
 * them (nsh opens a hover card for a hovering pointer only). On the same surface as `Reveal`'s card. */
export function SessionHover(props: { host: Host; id: string; title: string; trigger: JSX.Element }) {
  return (
    <HoverCard class="min-w-0 shrink" align="start" offset={overlay.clear} margin={overlay.margin} popupClass={`${width} max-w-full`} trigger={props.trigger}>
      <Surface kind="popover" class="max-h-full shrink overflow-hidden rounded-(--radius) p-3">
        <If when={props.host.sessions().find((info) => info.id === props.id)}>
          {(info) => <SessionDetails host={props.host} session={info()} title={props.title} />}
        </If>
      </Surface>
    </HoverCard>
  );
}
