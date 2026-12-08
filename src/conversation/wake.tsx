// The divider that leads an autonomous reply: a hairline, what woke the agent, and when. Each background run it names
// is a press away from its panel, and reads its status from the live run (the marker's own is the fallback when the
// run is not among the loaded messages).
import { computed, Text, View } from "nsh";
import { Button as Pressable } from "nsh/base";
import { Bot, Check, Square, X } from "nsh-icon-lucide";
import { openPanel } from "../panels";
import { type AgentMessage, statusOf, subagentRun, type Wake, wakeOf } from "../host/messages";
import { timeAt } from "../ui/age";
import { Icon } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";
import { focusRing, hover, press } from "../ui/states";
import { runFacts, runLive } from "./runs";
import { ToolScope, workspaceIn } from "./scope";
import { textOf } from "./turns";

type Mark = Wake["runs"][number];
type Ended = Pick<Mark, "name" | "status">;

const verbs: Record<Mark["status"], string> = { done: "finished", failed: "failed", stopped: "stopped" };

const gerunds: Record<Mark["status"], string> = { done: "finishing", failed: "failing", stopped: "stopping" };
const plural = (runs: readonly Ended[], said: Record<Mark["status"], string>, ended: string) =>
  `${runs.length} agents ${runs.every((run) => run.status === runs[0].status) ? said[runs[0].status] : ended}`;

/** The several runs' count and what became of them: "3 agents finished" ("ended" when they did not end alike). */
export const wakeHeading = (runs: readonly Ended[]) => plural(runs, verbs, "ended");

/** What woke the agent, in a line: "Audit finished", "3 agents finished: a, b, c", "The agent continued on its own". */
export function wakeTitle(runs: readonly Ended[]) {
  if (runs.length === 0) return "The agent continued on its own";
  if (runs.length === 1) return `${runs[0].name} ${verbs[runs[0].status]}`;
  return `${wakeHeading(runs)}: ${runs.map((run) => run.name).join(", ")}`;
}

/** The row's spoken label: "Woken by Audit finishing", "Woken by 3 agents finishing: a, b, c". */
export function wakeSpoken(runs: readonly Ended[]) {
  if (runs.length === 0) return wakeTitle(runs);
  if (runs.length === 1) return `Woken by ${runs[0].name} ${gerunds[runs[0].status]}`;
  return `Woken by ${plural(runs, gerunds, "ending")}: ${runs.map((run) => run.name).join(", ")}`;
}

/** The marker as a line of the turn's rail and the row's label. */
export const wakeLabel = (message: AgentMessage) => {
  const wake = wakeOf(message);
  return wake ? wakeTitle(wake.runs) : textOf(message);
};

const marks = { done: Check, failed: X, stopped: Square };

/** A run's status and elapsed time read live: from the run when the chat holds it, else as the marker said. */
function liveRun(scope: ReturnType<typeof ToolScope>, mark: Mark) {
  const run = computed(() => scope && subagentRun(scope.host.chat(scope.session).messages, mark.toolCallId));
  const status = computed(() => {
    const found = run();
    if (!scope || !found) return mark.status;
    const now = statusOf(found, runLive(scope, found));
    return now === "done" || now === "failed" || now === "stopped" ? now : mark.status;
  });
  const took = computed(() => {
    const found = run();
    return found ? runFacts(found, false, Date.now, workspaceIn(scope)).took : undefined;
  });
  return { status, took };
}

export function WakeDivider(props: { wake: Wake }) {
  const scope = ToolScope();
  const runs = props.wake.runs.map((mark) => ({ mark, ...liveRun(scope, mark) }));
  const ended = () => runs.map(({ mark, status }) => ({ name: mark.name, status: status() }));
  const title = () => wakeTitle(ended());
  const open = (toolCallId: string) => scope && openPanel(scope.host, scope.session, { kind: "subagent", toolCallId, turn: scope.rowMessages?.() });
  const failed = () => ended().some((run) => run.status === "failed");
  const tone = (status: Mark["status"]) => (status === "failed" ? "text-destructive" : "text-muted-foreground");
  const pressable = `${smallHeight} flex-row items-center gap-1.5 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`;
  const when = () => timeAt(props.wake.at, Date.now());
  const single = runs.length === 1 ? runs[0] : undefined;
  return (
    <View accessibilityLabel={wakeSpoken(ended())} class="flex-row items-center gap-3">
      <View class="h-(--hairline) w-4 shrink-0 bg-border" />
      <View class="shrink flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
        <If when={single} else={
          <>
            <View class="flex-row items-center gap-1.5">
              <Icon icon={Bot} size={iconSize.inline} class={failed() ? "text-destructive" : "text-muted-foreground"} />
              <If when={runs.length} else={<Text class="text-sm text-muted-foreground">{title()}</Text>}>
                <Text class="text-sm text-muted-foreground">{`${wakeHeading(ended())}:`}</Text>
              </If>
            </View>
            <Each of={runs} key="index">
              {(run, index) => (
                <View class="flex-row items-center">
                  <Pressable accessibilityLabel={`Open ${run().mark.name}`} onPress={() => open(run().mark.toolCallId)} class={`${pressable} -mx-1.5`}>
                    <Icon icon={marks[run().status()]} size={iconSize.inline} class={tone(run().status())} />
                    <Text class={`text-sm ${tone(run().status())}`}>{run().mark.name}</Text>
                  </Pressable>
                  <If when={index() < runs.length - 1}>
                    <Text class="text-sm text-muted-foreground">,</Text>
                  </If>
                </View>
              )}
            </Each>
          </>
        }>
          {(run) => (
            <Pressable accessibilityLabel={`Open ${run().mark.name}`} onPress={() => open(run().mark.toolCallId)} class={`${pressable} -mx-1.5`}>
              <Icon icon={marks[run().status()]} size={iconSize.inline} class={tone(run().status())} />
              <Text class={`text-sm ${tone(run().status())}`}>{title()}</Text>
            </Pressable>
          )}
        </If>
        <Text class="text-xs tabular-nums text-faint">{[when(), single?.took()].filter(Boolean).join(" · ")}</Text>
      </View>
      <View class="h-(--hairline) min-w-4 flex-1 bg-border" />
    </View>
  );
}
