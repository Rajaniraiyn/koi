// The subagents at work in the running turn, as T3 Code shows them over its
// composer: a chip each (its name, a turning ring or how it ended, how long it
// has been at it). On the desktops resting on a chip shows a hover card with
// its live last steps; pressing one opens its panel, at once on a touch screen
// (which has no hover). Nothing shows while no subagent runs in the turn.
import { Text, View } from "nsh";
import { Button as Pressable, HoverCard } from "nsh/base";
import { Icon } from "nsh-icon";
import { Bot, Check, Square, X } from "nsh-icon-lucide";
import type { Host } from "../host";
import { type SubagentRun, type SubagentStatus, subagentsIn } from "../host/messages";
import { openPanel } from "../panels";
import { Button } from "../ui/button";
import { focusRing } from "../ui/focus-ring";
import { iconSize, small } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { cardClass } from "./row";
import { runFacts, stepTitle, stepsSaid, subagentStates, ticking } from "./runs";
import { pointer } from "../lib/platform";

/** How a run ended, as a mark: a check, a cross, a stop (none while it runs). */
const ends: Record<SubagentStatus, { icon: string; tone: string } | undefined> = {
  running: undefined,
  done: { icon: Check, tone: "text-up" },
  failed: { icon: X, tone: "text-destructive" },
  stopped: { icon: Square, tone: "text-muted-foreground" },
  background: { icon: Bot, tone: "text-muted-foreground" },
};

/** A run's status as a mark: a turning ring while it runs. */
export function StatusMark(props: { status: SubagentStatus }) {
  return (
    <If when={ends[props.status]} else={<Spinner size={iconSize.small} />}>
      {(end) => <Icon icon={end().icon} size={iconSize.small} class={end().tone} label={subagentStates[props.status]} />}
    </If>
  );
}

/** How many of a run's last steps its card lists. */
const recent = 5;

/** What resting on a subagent shows: its name and status, its last steps as they come, Open. */
export function SubagentCard(props: { run: SubagentRun; live: boolean; now: number; workspace?: string; onOpen: () => void }) {
  const facts = () => runFacts(props.run, props.live, props.now, props.workspace);
  const last = () => props.run.steps.map((part) => stepTitle(part, props.workspace)).filter(Boolean).slice(-recent);
  return (
    <View class="w-80 gap-2">
      <View class="gap-0.5">
        <Text class="line-clamp-2 text-sm font-medium text-popover-foreground">{facts().name}</Text>
        <View class="flex-row items-center gap-1.5">
          <StatusMark status={facts().status} />
          <Text class="text-xs text-muted-foreground tabular-nums">
            {[subagentStates[facts().status], facts().type, props.run.info?.model, facts().steps ? stepsSaid(facts().steps) : "", facts().took ?? ""].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </View>
      <If when={last().length} else={<Text class="text-xs text-muted-foreground">{props.run.info?.summary ?? "No steps yet"}</Text>}>
        <View accessibilityLabel="Last steps" class="gap-1 border-l border-border pl-2">
          <Each of={last()} key="index">{(step) => <Text class="line-clamp-1 text-xs text-foreground/80">{step()}</Text>}</Each>
        </View>
      </If>
      <If when={props.run.info?.error}>{(error) => <Text class="line-clamp-3 text-xs text-destructive">{error()}</Text>}</If>
      <Button label="Open" onPress={props.onOpen} class="self-start" />
    </View>
  );
}

/** A subagent's chip: its mark, its name, its elapsed time; a hover card on the desktops; Open when pressed. */
function Chip(props: { run: SubagentRun; now: number; workspace?: string; onOpen: () => void }) {
  const facts = () => runFacts(props.run, true, props.now, props.workspace);
  const chip = (
    <Pressable
      onPress={props.onOpen}
      accessibilityLabel={`${facts().name}: ${subagentStates[facts().status]}`}
      class={`${small} max-w-64 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-2.5 hover:bg-hover active:bg-selected ${focusRing}`}
    >
      <StatusMark status={facts().status} />
      <Text class="line-clamp-1 shrink text-xs text-foreground">{facts().name}</Text>
      <If when={facts().took}>{(took) => <Text class="text-xs text-muted-foreground tabular-nums">{took()}</Text>}</If>
    </Pressable>
  );
  return (
    <If when={pointer} else={chip}>
      <HoverCard trigger={chip} placement="top" align="start" offset={6} margin={8} popupClass={cardClass}>
        <SubagentCard run={props.run} live now={props.now} workspace={props.workspace} onOpen={props.onOpen} />
      </HoverCard>
    </If>
  );
}

/** The subagents of the running turn, over the composer; nothing once the turn ends or while it has none. */
export function SubagentBar(props: { host: Host; session: string }) {
  const chat = () => props.host.chat(props.session);
  const live = () => chat().status === "streaming" || chat().status === "submitted";
  const runs = () => {
    const last = chat().messages.at(-1);
    return live() && last?.role === "assistant" ? subagentsIn(last) : [];
  };
  const now = ticking(() => runs().some((run) => run.info?.status === "running"));
  const workspace = () => props.host.sessions().find((session) => session.id === props.session)?.workspace;
  return (
    <If when={runs().length}>
      <View accessibilityLabel="Subagents" accessibilityLiveRegion="polite" class="flex-row flex-wrap gap-1.5 px-1">
        <Each of={runs()} key={(run) => run.toolCallId}>
          {(run) => <Chip run={run()} now={now()} workspace={workspace()} onOpen={() => openPanel(props.host, props.session, { kind: "subagent", toolCallId: run().toolCallId })} />}
        </Each>
      </View>
    </If>
  );
}
