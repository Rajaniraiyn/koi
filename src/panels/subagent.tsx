import { cleanup, computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Empty } from "../ui/empty";
import { Button as Pressable } from "nsh/base";
import { locateRun } from "../conversation/locate";
import { useRunLease } from "../conversation/scope";
import type { Host } from "../host";
import { type AgentMessage, parentOf } from "../host/messages";
import { readRun } from "../conversation/run-reader";
import { completeRun, elidedOf } from "../host/steps";
import { ancestors, statusTable } from "../conversation/agents";
import { AgentsRow } from "../conversation/agents-row";
import { AgentAvatar, avatarSize } from "../conversation/agent-stack";
import { harnessIcon } from "../ui/harness-icon";
import { Button } from "../ui/button";
import { openParent } from "./parent";
import { Work } from "../conversation/work";
import { Words } from "../conversation/message";
import { followLink, type OnLink } from "../app/links";
import { z } from "zod";
import { definePanel, type Where } from "./kind";
import { agentOf, sessionAgents, stepsSaid, tookOf } from "../conversation/runs";
import { ToolScope } from "../conversation/scope";
import { compact } from "../conversation/usage";
import { type Segment, sameSegments, segments } from "../conversation/segments";
import { focusRing, hover } from "../ui/states";
import * as icon from "../ui/icon";
import { type } from "../ui/type";

/** The tool call that started the subagent (Claude's Task/Agent, Codex's collab agents). */
type SubagentData = {
  kind: "subagent";
  toolCallId: string;
  /** The turn that opened the panel, including replies the conversation paged in. */
  turn?: AgentMessage[];
};

/** What the agent was asked, under its header in the panel's own words rather than as its parent's call: a few lines,
 * the rest a press away. */
function Task(props: { prompt: string }) {
  const open = signal(false);
  const long = () => props.prompt.split("\n").length > 3 || props.prompt.length > 240;
  const text = () => <Text class={`${type.body} text-muted-foreground ${long() && !open() ? "line-clamp-3" : ""}`}>{props.prompt}</Text>;
  return (
    <If when={long()} else={<View selectable>{text()}</View>}>
      <Pressable
        onPress={() => open.set(!open())}
        accessibilityLabel="Task"
        accessibilityDescription={props.prompt}
        accessibilityState={{ expanded: open() }}
        class={`-mx-1 rounded-(--radius-control) px-1 ${hover("hover:bg-hover")} ${focusRing}`}
      >
        {text()}
      </Pressable>
    </If>
  );
}

function Report(props: { result?: string; error?: string; onLink: OnLink }) {
  return (
    <View class="gap-1 border-t-(length:--hairline) border-border pt-3">
      <Text class={`${type.meta} font-medium text-muted-foreground`}>{props.error && !props.result ? "Error" : "Report"}</Text>
      <If when={props.result}>{(result) => <Words words={{ text: result(), streaming: false }} onLink={props.onLink} />}</If>
      <If when={props.error}>{(error) => <Text class={`${type.body} text-destructive`}>{error()}</Text>}</If>
    </View>
  );
}

export function SubagentPanel(props: Where & { panel: SubagentData; shown?: () => boolean }) {
  return (
    <If when={props.session} else={<Empty icon={icon.agent} title="No session" detail="A subagent's work is in its session's conversation." />}>
      {(session) => <Run host={props.host} workspace={props.workspace} session={session()} panel={props.panel} shown={props.shown} />}
    </If>
  );
}

function Run(props: { host: Host; workspace: string; session: string; panel: SubagentData; shown?: () => boolean }) {
  // A hidden panel (kept mounted behind another) holds no lease: the run streams only while its view is shown.
  useRunLease(() => props.host, () => props.session, () => props.panel.toolCallId, () => props.shown?.() ?? true);
  const chat = () => props.host.chat(props.session);
  // A panel opened with no turn (kept links, a relaunch) whose reply the conversation does not hold is read from the store.
  const located = signal<AgentMessage[]>();
  const held = computed(() => props.panel.turn ?? located());
  // A reply a page of history carried holds only a preview of the run's steps (`host/steps.ts`): a panel the dock restored,
  // or opened from anywhere but the row (which reads them first), reads them whole through the one reader the conversation's row uses (`run-reader.ts`), which shares a read under way and
  // does not repeat one that failed for the open that made it.
  const whole = signal<{ from: AgentMessage[]; turn: AgentMessage[] }>();
  effect(() => {
    const from = held();
    const run = props.panel.toolCallId;
    if (!from) return;
    const [host, session] = untracked(() => [props.host, props.session] as const);
    const marked = from.map((message) => message.parts.flatMap((part) => (parentOf(part) === run ? [elidedOf(part)] : [])).find(Boolean));
    if (!marked.some(Boolean)) return;
    void Promise.all(
      from.map(async (message, at) => {
        const mark = marked[at];
        const steps = mark ? await readRun(host, session, message.id, mark.ordinal, run, false) : [];
        return steps.length ? completeRun(message, run, steps) : message;
      }),
    ).then((turn) => !gone && whole.set({ from, turn }));
  });
  // The reply holding the run, once there is one: the turn it was opened with, else the one read from the store, whole.
  const scope = computed(() => {
    const turn = whole()?.from === held() ? whole()?.turn : held();
    return { host: props.host, session: props.session, rowMessages: turn && (() => turn) };
  });
  // The agent as every surface reads it: from the session's runs by id (its tree, so that it knows its place), not from the reply a view happens to hold.
  const { forest, node } = agentOf(scope, () => props.panel.toolCallId, () => props.workspace, () => props.shown?.() ?? true);
  let gone = false;
  cleanup(() => { gone = true; });
  effect(() => {
    if (node() || props.panel.turn) return;
    untracked(() => void locateRun(props.host, props.session, props.panel.toolCallId).then((turn) => !gone && turn && located.set(turn)).catch(() => {}));
  });
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => void props.host.approve(props.session, approvalId, decision);
  const followIn: OnLink = (url, modifiers) => void followLink(props.host, props.workspace, url, { modifiers });
  return (
    <If when={node()} else={<Empty icon={icon.agent} title="Not in the conversation" detail="This subagent's work is not in the conversation." />}>
      {(agent) => {
        const info = () => agent().run.info;
        const meta = () =>
          [
            statusTable[agent().status].label,
            agent().type,
            agent().model,
            agent().steps ? stepsSaid(agent().steps) : "",
            tookOf(agent()) ?? "",
            agent().tokens ? `${compact(agent().tokens ?? 0)} tokens` : "",
          ].filter(Boolean);
        // What the parent's call asked, when it says more than the title does: a prompt that is its title, give or take
        // its full stop, is said once.
        const asked = () => {
          const prompt = info()?.prompt?.trim();
          return prompt && plain(prompt) !== plain(agent().title) ? prompt : undefined;
        };
        const steps = computed<Segment[]>((before) => segments(agent().run.message.parts, agent().id, before), { equals: sameSegments });
        const report = () => {
          const result = info()?.result;
          if (!result?.trim()) return undefined;
          const last = steps().findLast((step) => step.kind === "text");
          return last?.text.trim() === result.trim() ? undefined : result;
        };
        const problem = () => info()?.error?.trim();
        const summary = () => {
          if (steps().length || report() || problem()) return undefined;
          return info()?.summary || (agent().status === "running" ? (info()?.prompt ? undefined : "Waiting for activity…") : "No activity was recorded.");
        };
        const where = { host: props.host, workspace: props.workspace, session: props.session };
        return (
          <ToolScope.Provider value={scope()}>
            <View class="flex-1">
              {/* One line for who it is and the way back, one for how it stands: its status, kind, model, steps, time, tokens. */}
              <View accessibilityLiveRegion="polite" class="gap-0.5 border-b-(length:--hairline) border-border px-4 py-2">
                <View class="flex-row items-center gap-2">
                  <AgentAvatar harness={agent().harness} status={agent().status} />
                  <Text role="header" class={`line-clamp-2 min-w-0 flex-1 ${type.body} font-medium text-foreground`}>{agent().title}</Text>
                  {/* Only for a nested agent: a top-level one's parent is the conversation beside it (or under it, Back away). */}
                  <If when={ancestors(forest(), agent())[0]}>
                    {(parent) => <Button label="Open parent" variant="ghost" size="small" class="shrink-0" onPress={() => openParent(where, parent())} />}
                  </If>
                </View>
                {/* Under the title: past the circle and the line's gap (`gap-2`). */}
                <Text style={{ paddingStart: avatarSize() + 8 }} class={`line-clamp-1 ${type.meta} tabular-nums text-muted-foreground`}>{meta().join(" · ")}</Text>
              </View>
              <Scroll class="flex-1" contentClass="gap-3 px-4 py-3">
                {/* The prompt, unless the title already says it all (a one-line prompt is its own title). */}
                <If when={asked()}>{(prompt) => <Task prompt={prompt()} />}</If>
                <Each of={steps()} key={(step) => step.key}>
                  {(segment) => (
                    <If
                      when={stepsOf(segment())}
                      else={
                        <If when={wordsOf(segment())} else={<If when={agentsOf(segment())}>{(group) => <AgentsRow id={group().key} ids={group().ids} />}</If>}>
                          {(text) => <Words words={text()} onLink={followIn} />}
                        </If>
                      }
                    >
                      {(steps) => <Work steps={steps()} onApprove={approve} />}
                    </If>
                  )}
                </Each>
                <If when={summary()}>{(text) => <Text class={`${type.body} text-muted-foreground`}>{text()}</Text>}</If>
                <If when={report() || problem()}><Report result={report()} error={problem()} onLink={followIn} /></If>
              </Scroll>
            </View>
          </ToolScope.Provider>
        );
      }}
    </If>
  );
}

/** A line as said, its case and closing punctuation aside. */
const plain = (text: string) => text.trim().replace(/[.!?…\s]+$/, "").toLowerCase();

const stepsOf = (segment: Segment) => (segment.kind === "work" ? segment.steps : null);
const wordsOf = (segment: Segment) => (segment.kind === "text" ? segment : null);
const agentsOf = (segment: Segment) => (segment.kind === "agents" ? segment : null);

export const subagentPanel = definePanel<SubagentData>({
  kind: "subagent",
  name: "Subagent",
  icon: icon.agent,
  id: (panel) => panel.toolCallId,
  // The turn is what the conversation shows; a subagent panel read back finds its run in the session itself.
  data: z.object({ kind: z.literal("subagent"), toolCallId: z.string() }),
  follows: () => true,
  Content: SubagentPanel,
  // Latest first, an agent beside the one that started it.
  suggest: (where) => {
    const session = where.session;
    if (!session) return undefined;
    const nodes = sessionAgents({ host: where.host, session }, where.workspace);
    const titles = new Map(nodes.map((node) => [node.id, node.title]));
    return {
      title: "Subagents",
      // A delegated task is the delegated panel's to list.
      rows: nodes.filter((node) => node.origin === "native").reverse().map((node) => {
        const under = node.parentId ? titles.get(node.parentId) : undefined;
        return { id: node.id, icon: harnessIcon(node.harness ?? ""), title: node.title, detail: under ? `${statusTable[node.status].label} · under ${under}` : statusTable[node.status].label, panel: { kind: "subagent" as const, toolCallId: node.id } };
      }),
    };
  },
});
