import { cleanup, computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Empty } from "../ui/empty";
import { Button as Pressable } from "nsh/base";
import { locateRun } from "../conversation/locate";
import { useChatLease } from "../conversation/scope";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { active, ancestors, statusTable } from "../conversation/agents";
import { AgentMark, AgentsRow } from "../conversation/agents-row";
import { Button } from "../ui/button";
import { openParent } from "./parent";
import { Work } from "../conversation/work";
import { Words } from "../conversation/message";
import { followLink } from "../app/links";
import { Glyph } from "../ui/glyph";
import { z } from "zod";
import { definePanel, type Where } from "./kind";
import { agentOf, sessionAgents, stepsSaid, ticking, tookOf } from "../conversation/runs";
import { ToolScope } from "../conversation/scope";
import { compact } from "../conversation/usage";
import { type Segment, sameSegments, segments } from "../conversation/segments";
import { focusRing, hover } from "../ui/states";
import * as icon from "../ui/icon";

/** The tool call that started the subagent (Claude's Task/Agent, Codex's collab agents). */
type SubagentData = {
  kind: "subagent";
  toolCallId: string;
  /** The turn that opened the panel, including replies the conversation paged in. */
  turn?: AgentMessage[];
};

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
          <Glyph icon={open() ? icon.chevronDown : icon.chevronRight} role="mark" class="text-muted-foreground" />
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
    <If when={props.session} else={<Empty icon={icon.agent} title="No session" detail="A subagent's work is in its session's conversation." />}>
      {(session) => <Run host={props.host} workspace={props.workspace} session={session()} panel={props.panel} />}
    </If>
  );
}

function Run(props: { host: Host; workspace: string; session: string; panel: SubagentData }) {
  useChatLease(() => props.host, () => props.session);
  const chat = () => props.host.chat(props.session);
  // A panel opened with no turn (kept links, a relaunch) whose reply the conversation does not hold is read from the store.
  const located = signal<AgentMessage[]>();
  const rowMessages = () => props.panel.turn ?? located() ?? [];
  const scope = {
    host: props.host,
    session: props.session,
    rowMessages: props.panel.turn || located() ? rowMessages : undefined,
  };
  // The agent as every surface reads it: from the session's runs by id (its tree, so that it knows its place), not from the reply a view happens to hold.
  const { forest, node } = agentOf(() => scope, () => props.panel.toolCallId, () => props.workspace);
  const now = ticking(() => {
    const status = node()?.status;
    return !!status && active(status);
  });
  let gone = false;
  cleanup(() => { gone = true; });
  effect(() => {
    if (node() || props.panel.turn) return;
    untracked(() => void locateRun(props.host, props.session, props.panel.toolCallId).then((turn) => !gone && turn && located.set(turn)).catch(() => {}));
  });
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => void props.host.approve(props.session, approvalId, decision);
  const followIn = (url: string) => void followLink(props.host, props.workspace, url);
  return (
    <If when={node()} else={<Empty icon={icon.agent} title="Not in the conversation" detail="This subagent's work is not in the conversation." />}>
      {(agent) => {
        const info = () => agent().run.info;
        const meta = () =>
          [
            agent().type,
            agent().model,
            agent().steps ? stepsSaid(agent().steps) : "",
            tookOf(agent(), now()) ?? "",
            agent().tokens ? `${compact(agent().tokens ?? 0)} tokens` : "",
          ].filter(Boolean);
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
          <ToolScope.Provider value={scope}>
            <View class="flex-1">
              <View accessibilityLiveRegion="polite" class="gap-1 border-b-(length:--hairline) border-border px-4 py-3">
                <View class="flex-row items-center gap-2">
                  <AgentMark status={agent().status} />
                  <Text role="header" class="line-clamp-2 min-w-0 shrink text-sm font-medium text-foreground">{agent().title}</Text>
                  <Text class="shrink-0 text-xs text-muted-foreground">{statusTable[agent().status].label}</Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-x-2 gap-y-1 ps-6">
                  <If when={meta().length}>
                    <Text class="min-w-0 shrink text-xs tabular-nums text-muted-foreground">{meta().join(" · ")}</Text>
                  </If>
                  <Button label="Open parent" variant="ghost" size="small" class="ms-auto" onPress={() => openParent(where, agent(), ancestors(forest(), agent())[0], chat().messages)} />
                </View>
              </View>
              <Scroll class="flex-1" contentClass="gap-3 px-4 py-3">
                <If when={info()?.prompt}>{(prompt) => <Task prompt={prompt()} />}</If>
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
const agentsOf = (segment: Segment) => (segment.kind === "agents" ? segment : null);

export const subagentPanel = definePanel<SubagentData>({
  kind: "subagent",
  name: "Subagent",
  icon: icon.agent,
  id: (panel) => panel.toolCallId,
  // The turn is what the conversation shows; a subagent panel read back finds its run in the session itself.
  data: z.object({ kind: z.literal("subagent"), toolCallId: z.string() }),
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
        return { id: node.id, icon: icon.agent, title: node.title, detail: under ? `${statusTable[node.status].label} · under ${under}` : statusTable[node.status].label, panel: { kind: "subagent" as const, toolCallId: node.id } };
      }),
    };
  },
});
