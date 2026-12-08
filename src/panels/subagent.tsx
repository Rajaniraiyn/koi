import { computed, Scroll, signal, Text, View } from "nsh";
import { Empty } from "../ui/empty";
import { Button as Pressable } from "nsh/base";
import { Bot, Check, ChevronDown, ChevronRight, Square, X } from "nsh-icon-lucide";
import { useChatLease } from "../conversation/scope";
import type { Host } from "../host";
import { type AgentMessage, subagentRun, subagentsIn, type SubagentStatus } from "../host/messages";
import { Work } from "../conversation/work";
import { Words } from "../conversation/message";
import { followLink } from "../app/links";
import { Glyph, Icon } from "../ui/glyph";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { definePanel, messagesIn, type Where } from "./kind";
import { runFacts, runLive, stepsSaid, subagentStates, ticking } from "../conversation/runs";
import { ToolScope } from "../conversation/scope";
import { compact } from "../conversation/usage";
import { type Segment, sameSegments, segments } from "../conversation/segments";
import { focusRing, hover } from "../ui/states";

/** The tool call that started the subagent (Claude's Task/Agent, Codex's collab agents). */
type SubagentData = {
  kind: "subagent";
  toolCallId: string;
  /** The turn that opened the panel, including replies the conversation paged in. */
  turn?: AgentMessage[];
};

const ends: Record<Exclude<SubagentStatus, "running">, { icon: string; tone: string }> = {
  done: { icon: Check, tone: "text-up" },
  failed: { icon: X, tone: "text-destructive" },
  stopped: { icon: Square, tone: "text-muted-foreground" },
  background: { icon: Bot, tone: "text-muted-foreground" },
};

function StatusMark(props: { status: SubagentStatus }) {
  return (
    <If when={props.status === "running" ? undefined : ends[props.status]} else={<Spinner size={iconSize.inline} />}>
      {(end) => <Icon icon={end().icon} size={iconSize.inline} class={end().tone} />}
    </If>
  );
}

function Task(props: { prompt: string }) {
  const open = signal(false);
  const long = () => props.prompt.split("\n").length > 4 || props.prompt.length > 320;
  return (
    <View class="gap-1 rounded-(--radius) border-(length:--hairline) border-border bg-card px-3 py-2">
      <Pressable
        onPress={() => open.set(!open())}
        disabled={!long()}
        accessibilityLabel="Task"
        class={`-mx-1 flex-row items-center gap-1 self-start rounded-(--radius-control) px-1 ${hover("hover:bg-hover")} ${focusRing}`}
      >
        <Text class="text-xs font-medium text-muted-foreground">Task</Text>
        <If when={long()}>
          <Glyph icon={open() ? ChevronDown : ChevronRight} role="mark" class="text-muted-foreground" />
        </If>
      </Pressable>
      <View selectable>
        <Text class={`text-sm text-foreground/80 ${long() && !open() ? "line-clamp-4" : ""}`}>{props.prompt}</Text>
      </View>
    </View>
  );
}

function Report(props: { result?: string; error?: string; onLink: (url: string) => void }) {
  return (
    <View class="gap-1 border-t-(length:--hairline) border-border pt-3">
      <Text class="text-xs font-medium text-muted-foreground">{props.error && !props.result ? "Error" : "Report"}</Text>
      <If when={props.result}>{(result) => <Words words={{ text: result(), streaming: false }} onLink={props.onLink} />}</If>
      <If when={props.error}>{(error) => <Text class="text-sm text-destructive">{error()}</Text>}</If>
    </View>
  );
}

export function SubagentPanel(props: Where & { panel: SubagentData }) {
  return (
    <If when={props.session} else={<Empty icon={Bot} title="No session" detail="A subagent's work is in its session's conversation." />}>
      {(session) => <Run host={props.host} workspace={props.workspace} session={session()} panel={props.panel} />}
    </If>
  );
}

function Run(props: { host: Host; workspace: string; session: string; panel: SubagentData }) {
  useChatLease(() => props.host, () => props.session);
  const chat = () => props.host.chat(props.session);
  const run = computed(() => subagentRun(chat().messages, props.panel.toolCallId) ?? subagentRun(props.panel.turn ?? [], props.panel.toolCallId));
  const rowMessages = () => {
    const turn = props.panel.turn ?? [];
    const reply = run()?.message;
    return reply ? turn.map((message) => message.id === reply.id ? reply : message) : turn;
  };
  const scope = {
    host: props.host,
    session: props.session,
    rowMessages: props.panel.turn ? rowMessages : undefined,
  };
  const live = () => {
    const shown = run();
    return !!shown && runLive(scope, shown);
  };
  const now = ticking(() => live() && run()?.info?.status === "running");
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => void props.host.approve(props.session, approvalId, decision);
  const followIn = (url: string) => void followLink(props.host, props.workspace, url);
  return (
    <If
      when={run()}
      else={<Empty icon={Bot} title="Not in the conversation" detail="This subagent's work is not in the conversation." />}
    >
      {(run) => {
        const facts = computed(() => runFacts(run(), live(), now, props.workspace));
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
        const report = () => {
          const result = info()?.result;
          if (!result?.trim()) return undefined;
          const last = steps().findLast((step) => step.kind === "text");
          return last?.text.trim() === result.trim() ? undefined : result;
        };
        const problem = () => info()?.error?.trim();
        const summary = () => {
          if (steps().length || report() || problem()) return undefined;
          return info()?.summary || (facts().status === "running" ? (info()?.prompt ? undefined : "Waiting for activity…") : "No activity was recorded.");
        };
        return (
          <ToolScope.Provider value={scope}>
            <View class="flex-1">
              <View accessibilityLiveRegion="polite" class="gap-1 border-b-(length:--hairline) border-border px-4 py-3">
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
                <Each of={steps()} key={(step) => step.key}>
                  {(segment) => (
                    <If when={stepsOf(segment())} else={<If when={wordsOf(segment())}>{(text) => <Words words={text()} onLink={followIn} />}</If>}>
                      {(steps) => <Work steps={steps()} onApprove={approve} />}
                    </If>
                  )}
                </Each>
                <If when={summary()}>{(text) => <Text class="text-sm text-muted-foreground">{text()}</Text>}</If>
                <If when={report() || problem()}><Report result={report()} error={problem()} onLink={followIn} /></If>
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

export const subagentPanel = definePanel<SubagentData>({
  kind: "subagent",
  name: "Subagent",
  icon: Bot,
  id: (panel) => panel.toolCallId,
  sessionBound: () => true,
  Content: SubagentPanel,
  // Latest first.
  suggest: (where) => {
    const session = where.session;
    if (!session) return undefined;
    const runs = messagesIn(where).flatMap((message) => (message.role === "assistant" ? subagentsIn(message) : [])).reverse();
    return {
      title: "Subagents",
      rows: runs.map((run) => {
        const facts = runFacts(run, runLive({ host: where.host, session }, run), Date.now, where.workspace);
        return { id: run.toolCallId, icon: Bot, title: facts.name, detail: subagentStates[facts.status], panel: { kind: "subagent", toolCallId: run.toolCallId } };
      }),
    };
  },
});
