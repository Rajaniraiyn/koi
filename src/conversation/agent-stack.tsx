// An agent drawn as who runs it: a circle holding its harness's mark (`HarnessIcon`), and several agents as a stack of
// those circles, each over the one before by about a third, a ring in the background colour between them so each keeps
// its edge. Past three a "+N" circle counts the rest, so a reply of sixty agents costs the width of four. A mark is the
// harness, never the status: what an agent's status is stays in words beside it (`statusTable`), and only a failure or a
// wait on the user tints the mark, so colour is never the only cue.
import { token, Text, View } from "nsh";
import { HarnessIcon } from "../ui/harness-icon";
import { iconSize } from "../ui/scale";
import { type AgentStatus, statusTable } from "./agents";
import { type } from "../ui/type";

/** What one circle shows: the harness that runs the agent (none: the generic agent mark) and how it stands. */
export type Avatar = { harness?: string; status?: AgentStatus };

/** The circles a stack shows before it counts the rest. */
const shown = 3;

/** A circle's size: an inline mark's with room for its ring around it, so it sits in a row's line at every scale. */
export const avatarSize = () => token("icon-sm") + 6;

/** How far each circle covers the one before: about a third of its width. */
const overlap = () => Math.round(avatarSize() * 0.3);

/** A failure inks its mark destructive and a wait on the user warns; anything else is the quiet mark. */
const ink = (status?: AgentStatus) => {
  const tone = status && statusTable[status].mark;
  return tone === "danger" ? "text-destructive" : tone === "warn" ? "text-warn" : "text-muted-foreground";
};

const circle = "items-center justify-center overflow-hidden rounded-full border-2 border-background bg-muted";

/** One agent's circle. */
export function AgentAvatar(props: Avatar & { first?: boolean }) {
  return (
    <View style={{ width: avatarSize(), height: avatarSize(), marginStart: props.first === false ? -overlap() : 0 }} class={`shrink-0 ${circle}`}>
      <HarnessIcon harness={props.harness} size={iconSize.mark} class={ink(props.status)} />
    </View>
  );
}

/** Agents as overlapping circles, the first three and then "+N" for the rest. Decorative: the row it leads names them. */
export function AgentStack(props: { agents: readonly Avatar[] }) {
  const head = () => (props.agents.length > shown + 1 ? props.agents.slice(0, shown) : props.agents);
  const rest = () => props.agents.length - head().length;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" class="shrink-0 flex-row items-center">
      <Each of={head()} key="index">
        {(agent, index) => <AgentAvatar harness={agent().harness} status={agent().status} first={index() === 0} />}
      </Each>
      <If when={rest() > 0}>
        <View style={{ height: avatarSize(), minWidth: avatarSize(), marginStart: -overlap() }} class={`shrink-0 px-0.5 ${circle}`}>
          <Text class={`${type.meta} font-medium tabular-nums text-muted-foreground`}>{`+${rest()}`}</Text>
        </View>
      </If>
    </View>
  );
}
