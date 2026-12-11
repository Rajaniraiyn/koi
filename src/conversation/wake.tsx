// The divider that leads an autonomous reply: a hairline, what woke the agent, and when. Each background run it names
// is a press away from its panel, and reads its status from the live run (the marker's own is the fallback when the
// run is not among the loaded messages).
//
// Space decides the shape: one run is one line that truncates its name; several runs are one line too (a count and
// what became of them, truncating) that discloses a list with a row per run, so ten agents on a 320 pt pane cost one
// line closed and ten tidy rows open, never a wrapped sentence. Input sets the rows' height (`row` is 44 pt under a finger).
// A run is drawn as who ran it (its harness's circle, `agent-stack.tsx`), several as a stack of them; its status is said
// in words beside it.
import { computed, Text, View } from "nsh";
import { Button as Pressable, Collapsible } from "nsh/base";
import { openPanel } from "../panels";
import { runsOf } from "../host/chat-index";
import { type AgentMessage, type Wake, wakeOf } from "../host/messages";
import { sessionOf } from "../host/session-table";
import type { Host } from "../host";
import { clockTime } from "../ui/time";
import { Glyph } from "../ui/glyph";
import { row, smallHeight } from "../ui/scale";
import { focusRing, hover, press } from "../ui/states";
import { agentStatus, nodeOf, statusTable, uniqueMarks, type AgentStatus, type WakeRun, wakeRun } from "./agents";
import { panelOf, toneClass } from "./agents-row";
import { AgentAvatar, AgentStack } from "./agent-stack";
import { disclosure } from "./disclosure";
import { agentsOf, said, tookOf } from "./runs";
import { ToolScope } from "./scope";
import { textOf } from "./turns";
import { wakeHeading, wakeRailLabel, wakeSpoken, wakeTitle, clipName, runNameText, type WakeInfo, type WakeRunLike } from "./wake-copy";
import { runName } from "../harness/subagent";
import * as icon from "../ui/icon";
import { type } from "../ui/type";

export { wakeHeading, wakeSpoken, wakeTitle, wakeRailLabel };
export type { WakeInfo, WakeRunLike };

function statusFromMark(status: Wake["runs"][number]["status"]): AgentStatus {
  // marker snapshot statuses are done/failed/stopped only
  return status;
}

type WakeCtx = { host: Host; session: string };

function liveWakeRuns(wake: Wake, ctx: WakeCtx): WakeRunLike[] {
  const index = runsOf(ctx.host.chat(ctx.session));
  return uniqueMarks(wake.runs).map((mark) => {
    const run = index.get(mark.toolCallId);
    if (run) {
      // live=true: keep native-running status as recorded; for unreachable delegated
      // runs we still get unreachable via agentStatus when link is offline.
      const status = agentStatus(run, true, true);
      const title = runName(run.info, run.call?.input).title;
      const machine = run.info?.remote?.machineName;
      return { name: title, status, machine };
    }
    return { name: clipName(mark.name) ?? runNameText(undefined), status: statusFromMark(mark.status) };
  });
}

/** The marker as a line of the turn's rail and the row's label. Reads live runs through the session's run index. */
function wakeLabel(wake: Wake, ctx: WakeCtx) {
  if (wake.cause === "compaction") return "Conversation compacted";
  if (wake.cause === "agent" || wake.runs.length === 0) return wakeRailLabel({ cause: wake.cause, runs: [] });
  return wakeRailLabel({ cause: wake.cause, runs: liveWakeRuns(wake, ctx) });
}

/**
 * What the rail says for the turn `head` starts, read only while its tick shows: the prompt's words, or what woke the
 * agent, whose runs are read live. The head's marker is read once here, so a streamed word reads no head.
 */
export function turnLabel(head: AgentMessage, ctx: WakeCtx): () => string {
  const wake = wakeOf(head);
  return wake ? () => wakeLabel(wake, ctx) : () => textOf(head);
}

export function WakeDivider(props: { wake: Wake }) {
  const scope = ToolScope();
  const marks = uniqueMarks(props.wake.runs);
  // Each run is read from the session's one tree, as its card is: its own node, else (not among the loaded replies) the marker's snapshot.
  const nodes = agentsOf(scope, () => marks.map((mark) => mark.toolCallId));
  const runs = marks.map((mark) => {
    const run = computed(() => wakeRun(mark, nodeOf(nodes(), mark.toolCallId)), { equals: (a, b) => a.node === b.node && a.status === b.status && a.title === b.title && a.snapshot === b.snapshot });
    // Its node counts live while it runs; a run not among the loaded replies says what its marker recorded.
    const took = () => {
      const found = run();
      return found.node ? tookOf(found.node) : said(found.mark.durationMs);
    };
    return { run, took };
  });
  const ended = () => runs.map(({ run }) => ({ name: run().title, status: run().status, machine: run().node?.machine?.name }));
  const info = (): WakeInfo => ({ cause: props.wake.cause, runs: ended() });
  const title = () => wakeTitle(info());
  // A delegated run opens its session on its machine, as its card does.
  const open = (found: WakeRun) => {
    if (!scope) return;
    openPanel(scope.host, scope.session, found.node ? panelOf(found.node, scope.rowMessages) : { kind: "subagent", toolCallId: found.id, turn: scope.rowMessages?.() });
  };
  // A run not among the loaded replies has no node to say its harness: the session's own ran it.
  const sessionHarness = () => scope && sessionOf(scope.host, scope.session)?.agent;
  const avatar = (found: WakeRun) => ({ harness: found.node?.harness ?? sessionHarness(), status: found.status });
  const tone = (status: AgentStatus) => toneClass[statusTable[status].text];
  const pressable = `min-w-0 shrink flex-row items-center gap-1.5 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`;
  const when = () => clockTime(props.wake.at);
  const several = runs.length > 1;
  const choices = disclosure(scope);
  const id = `wake:${marks.map((mark) => mark.toolCallId).join(",")}`;
  const expanded = () => choices.opened(id) ?? false;
  const single = runs.length === 1 ? runs[0] : undefined;
  const stamp = (took?: string) => [when(), took].filter(Boolean).join(" · ");
  /** A run not among the loaded replies is the marker's word of how it ended: said so. */
  const snapshot = (each: (typeof runs)[number]) => (each.run().snapshot ? [each.took(), "as it ended"].filter(Boolean).join(" · ") : each.took());
  const rule = <View class="h-(--hairline) w-4 shrink-0 bg-border" />;
  const tail = <View class="h-(--hairline) min-w-4 flex-1 bg-border" />;
  const runLine = (each: (typeof runs)[number]) => (
    <Pressable
      accessibilityLabel={`Open ${each.run().title}`}
      accessibilityDescription={each.run().snapshot ? "As it ended; it is not among the loaded replies" : statusTable[each.run().status].spoken}
      onPress={() => open(each.run())}
      class={`${row} -mx-1.5 gap-2 ${pressable} w-full`}
    >
      <AgentAvatar {...avatar(each.run())} />
      <Text class={`line-clamp-1 min-w-0 flex-1 ${type.body} ${tone(each.run().status)}`}>{each.run().title}</Text>
      <Text class={`shrink-0 ${type.meta} ${tone(each.run().status)}`}>{statusTable[each.run().status].label}</Text>
      <If when={snapshot(each)}>{(took) => <Text class={`shrink-0 ${type.meta} tabular-nums text-faint`}>{took()}</Text>}</If>
    </Pressable>
  );
  return (
    <If
      when={several}
      else={
        <View accessibilityLabel={wakeSpoken(info())} class="flex-row items-center gap-3">
          {rule}
          <View class="min-w-0 shrink flex-row items-center gap-2">
            <If when={single} else={<Text class={`line-clamp-1 shrink ${type.body} text-muted-foreground`}>{title()}</Text>}>
              {(only) => (
                <Pressable accessibilityLabel={`Open ${only().run().title}`} onPress={() => open(only().run())} class={`${smallHeight} -mx-1.5 ${pressable}`}>
                  <AgentAvatar {...avatar(only().run())} />
                  <Text class={`line-clamp-1 shrink ${type.body} ${tone(only().run().status)}`}>{title()}</Text>
                </Pressable>
              )}
            </If>
            <Text class={`shrink-0 ${type.meta} tabular-nums text-faint`}>{stamp(single && snapshot(single))}</Text>
          </View>
          {tail}
        </View>
      }
    >
      <Collapsible
        reveal
        open={expanded()}
        content={
          <View accessibilityLabel="Agents that woke the turn" class="ps-7 pt-1">
            <Each of={runs} key="index">{(each) => runLine(each())}</Each>
          </View>
        }
      >
        <View class="flex-row items-center gap-3">
          {rule}
          <Pressable
            accessibilityLabel={wakeSpoken(info())}
            accessibilityState={{ expanded: expanded() }}
            onPress={() => choices.choose(id, !expanded())}
            class={`${row} -mx-1.5 ${pressable}`}
          >
            <AgentStack agents={runs.map(({ run }) => avatar(run()))} />
            <Text class={`line-clamp-1 shrink ${type.body} text-muted-foreground`}>{title()}</Text>
            <Glyph icon={expanded() ? icon.chevronDown : icon.chevronRight} role="mark" class="shrink-0 text-muted-foreground" />
          </Pressable>
          <Text class={`shrink-0 ${type.meta} tabular-nums text-faint`}>{stamp()}</Text>
          {tail}
        </View>
      </Collapsible>
    </If>
  );
}
