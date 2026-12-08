// Chips over the composer for the running turn's subagents; pointer devices get a hover card, touch opens the panel.
import { computed, Text, View } from "nsh";
import { Button as Pressable, HoverCard } from "nsh/base";
import { Icon } from "../ui/glyph";
import { Bot, Check, Square, X } from "nsh-icon-lucide";
import { busy, type Host } from "../host";
import { type SubagentRun, type SubagentStatus, subagentsIn } from "../host/messages";
import { openPanel } from "../panels";
import { Button } from "../ui/button";
import { material } from "../ui/material";
import { iconSize, overlay, small } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { cardLook } from "./row";
import { runFacts, stepTitle, stepsSaid, subagentStates, ticking } from "./runs";
import { hover as hovers } from "../lib/input";
import { focusRing, hover, press } from "../ui/states";

const ends: Record<SubagentStatus, { icon: string; tone: string } | undefined> = {
  running: undefined,
  done: { icon: Check, tone: "text-up" },
  failed: { icon: X, tone: "text-destructive" },
  stopped: { icon: Square, tone: "text-muted-foreground" },
  background: { icon: Bot, tone: "text-muted-foreground" },
};

export function StatusMark(props: { status: SubagentStatus }) {
  return (
    <If when={ends[props.status]} else={<Spinner size={iconSize.inline} />}>
      {(end) => <Icon icon={end().icon} size={iconSize.inline} class={end().tone} label={subagentStates[props.status]} />}
    </If>
  );
}

const recent = 5;

function SubagentCard(props: { run: SubagentRun; live: boolean; now: number; workspace?: string; onOpen: () => void }) {
  const facts = computed(() => runFacts(props.run, props.live, () => props.now, props.workspace));
  const last = computed(() => {
    const titles: string[] = [];
    const { steps } = props.run;
    for (let index = steps.length - 1; index >= 0 && titles.length < recent; index--) {
      const title = stepTitle(steps[index], props.workspace);
      if (title) titles.push(title);
    }
    return titles.reverse();
  });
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
        <View accessibilityLabel="Last steps" class="gap-1 border-l-(length:--hairline) border-border pl-2">
          <Each of={last()} key="index">{(step) => <Text class="line-clamp-1 text-xs text-foreground/80">{step()}</Text>}</Each>
        </View>
      </If>
      <If when={props.run.info?.error}>{(error) => <Text class="line-clamp-3 text-xs text-destructive">{error()}</Text>}</If>
      <Button label="Open" onPress={props.onOpen} class="self-start" />
    </View>
  );
}

function Chip(props: { run: SubagentRun; now: number; workspace?: string; onOpen: () => void }) {
  const facts = computed(() => runFacts(props.run, true, () => props.now, props.workspace));
  const chip = (
    <Pressable
      onPress={props.onOpen}
      accessibilityLabel={`${facts().name}: ${subagentStates[facts().status]}`}
      class={`${small} max-w-64 flex-row items-center gap-1.5 rounded-full px-2.5 ${press.give} ${material("bar").class} ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
      style={material("bar").style}
    >
      <StatusMark status={facts().status} />
      <Text class="line-clamp-1 shrink text-xs text-foreground">{facts().name}</Text>
      <If when={facts().took}>{(took) => <Text class="text-xs text-muted-foreground tabular-nums">{took()}</Text>}</If>
    </Pressable>
  );
  return (
    <If when={hovers()} else={chip}>
      <HoverCard trigger={chip} placement="top" align="start" offset={overlay.clear} margin={overlay.margin} {...cardLook()}>
        <SubagentCard run={props.run} live now={props.now} workspace={props.workspace} onOpen={props.onOpen} />
      </HoverCard>
    </If>
  );
}

export function SubagentBar(props: { host: Host; session: string }) {
  const chat = () => props.host.chat(props.session);
  const live = () => busy(chat().status);
  const runs = computed(() => {
    const last = chat().messages.at(-1);
    return live() && last?.role === "assistant" ? subagentsIn(last) : [];
  });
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
