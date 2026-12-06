// A subagent's work beside the conversation, as T3 Code opens a child thread:
// a header with how it stands (its status, steps, time, model, tokens), the
// task it was given, its steps as the conversation shows the main agent's
// (the same tool rows, its words as Markdown), and its report. It follows the
// run live; its calls waiting for approval are answered here as anywhere.
import { computed, Scroll, signal, Text, View } from "nsh";
import { Button as Pressable, TextView } from "nsh/base";
import { Bot, ChevronDown, ChevronRight } from "nsh-icon-lucide";
import type { Host } from "../host";
import { subagentRun, subagentsIn } from "../host/messages";
import { StatusMark } from "../conversation/subagents";
import { Work } from "../conversation/work";
import { Glyph } from "../ui/glyph";
import { iconSize } from "../ui/scale";
import { definePanel, messagesIn, type Where } from "./kind";
import { prose, State } from "./parts";
import { runFacts, runLive, stepsSaid, subagentStates, ticking } from "../conversation/runs";
import { ToolScope } from "../conversation/scope";
import { compact } from "../conversation/usage";
import { type Segment, sameSegments, segments } from "../conversation/segments";
import { focusRing } from "../ui/states";

/** A subagent's work: the tool call that started it (Claude's Task/Agent, Codex's collab agents). */
type SubagentData = { kind: "subagent"; toolCallId: string };

/** The task it was given: a few lines, opening to all of it when it is long. */
function Task(props: { prompt: string }) {
  const open = signal(false);
  const long = () => props.prompt.split("\n").length > 4 || props.prompt.length > 320;
  return (
    <View class="gap-1 rounded-(--radius) border border-border bg-card px-3 py-2">
      <Pressable
        onPress={() => open.set(!open())}
        disabled={!long()}
        accessibilityLabel="Task"
        class={`-mx-1 flex-row items-center gap-1 self-start rounded-(--radius-control) px-1 ${long() ? `hover:bg-hover ${focusRing}` : ""}`}
      >
        <Text class="text-xs font-medium text-muted-foreground">Task</Text>
        <If when={long()}>
          <Glyph icon={open() ? ChevronDown : ChevronRight} size={iconSize.tiny} class="text-muted-foreground" />
        </If>
      </Pressable>
      <View selectable>
        <Text class={`text-sm text-foreground/80 ${long() && !open() ? "line-clamp-4" : ""}`}>{props.prompt}</Text>
      </View>
    </View>
  );
}

/** A finished run's report, or why it failed. */
function Report(props: { result?: string; error?: string }) {
  return (
    <View class="gap-1 border-t border-border pt-3">
      <Text class="text-xs font-medium text-muted-foreground">{props.error && !props.result ? "Error" : "Report"}</Text>
      <If when={props.result}>{(result) => <TextView selectable markdown={result()} classes={prose()} />}</If>
      <If when={props.error}>{(error) => <Text class="text-sm text-destructive">{error()}</Text>}</If>
    </View>
  );
}

export function SubagentPanel(props: Where & { panel: SubagentData }) {
  return (
    <If when={props.session} else={<State icon={Bot} title="No session" detail="A subagent's work is in its session's conversation." />}>
      {(session) => <Run host={props.host} workspace={props.workspace} session={session()} panel={props.panel} />}
    </If>
  );
}

function Run(props: { host: Host; workspace: string; session: string; panel: SubagentData }) {
  const scope = { host: props.host, session: props.session };
  const run = () => subagentRun(props.host.chat(props.session).messages, props.panel.toolCallId);
  const live = () => {
    const shown = run();
    return !!shown && runLive(scope, shown);
  };
  const now = ticking(() => live() && run()?.info?.status === "running");
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => void props.host.approve(props.session, approvalId, decision);
  return (
    <If
      when={run()}
      else={<State icon={Bot} title="Not in the conversation" detail="This subagent's work is not in the conversation." />}
    >
      {(run) => {
        const facts = () => runFacts(run(), live(), now(), props.workspace);
        const info = () => run().info;
        const meta = () =>
          [
            facts().type,
            info()?.model,
            facts().steps ? stepsSaid(facts().steps) : "",
            facts().took ?? "",
            info()?.usage?.totalTokens ? `${compact(info()?.usage?.totalTokens ?? 0)} tokens` : "",
          ].filter(Boolean);
        const steps = computed<Segment[]>((before) => segments(run().message.parts, run().toolCallId, before), { equals: sameSegments });
        return (
          <ToolScope.Provider value={scope}>
            <View class="flex-1">
              <View accessibilityLiveRegion="polite" class="gap-1 border-b border-border px-4 py-3">
                <View class="flex-row items-center gap-2">
                  <StatusMark status={facts().status} />
                  <Text class="line-clamp-2 shrink text-sm font-medium text-foreground">{facts().name}</Text>
                  <Text class="text-xs text-muted-foreground">{subagentStates[facts().status]}</Text>
                </View>
                <If when={meta().length}>
                  <Text class="pl-6 text-xs text-muted-foreground tabular-nums">{meta().join(" · ")}</Text>
                </If>
              </View>
              <Scroll class="flex-1" contentClass="gap-3 px-4 py-3">
                <If when={info()?.prompt}>{(prompt) => <Task prompt={prompt()} />}</If>
                <Each of={steps()} key="index">
                  {(segment) => (
                    <If when={stepsOf(segment())} else={<If when={wordsOf(segment())}>{(text) => <Words text={text().text} streaming={text().streaming} />}</If>}>
                      {(steps) => <Work steps={steps()} onApprove={approve} />}
                    </If>
                  )}
                </Each>
                <If when={!steps().length && facts().status === "running"}>
                  <Text class="text-sm text-muted-foreground">{info()?.summary ?? "Starting…"}</Text>
                </If>
                <If when={info()?.result || info()?.error ? info() : undefined}>{(ended) => <Report result={ended().result} error={ended().error} />}</If>
              </Scroll>
            </View>
          </ToolScope.Provider>
        );
      }}
    </If>
  );
}

const stepsOf = (segment: Segment) => (segment.kind === "work" ? segment.steps : null);
const wordsOf = (segment: Segment) => (segment.kind === "text" ? segment : null);

/** Its words, as Markdown, streaming while it writes. */
const Words = (props: { text: string; streaming: boolean }) => <TextView selectable markdown={props.text} options={{ streaming: props.streaming }} classes={prose()} />;

export const subagentPanel = definePanel<SubagentData>({
  kind: "subagent",
  name: "Subagent",
  icon: Bot,
  id: (panel) => panel.toolCallId,
  sessionBound: () => true,
  Content: SubagentPanel,
  // The session's subagents, the latest first.
  suggest: (where) => {
    const session = where.session;
    if (!session) return undefined;
    const runs = messagesIn(where).flatMap((message) => (message.role === "assistant" ? subagentsIn(message) : [])).reverse();
    return {
      title: "Subagents",
      rows: runs.map((run) => {
        const facts = runFacts(run, runLive({ host: where.host, session }, run), Date.now(), where.workspace);
        return { id: run.toolCallId, icon: Bot, title: facts.name, detail: subagentStates[facts.status], panel: { kind: "subagent", toolCallId: run.toolCallId } };
      }),
    };
  },
});
