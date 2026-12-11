// A reply's agents: its own subagents and the tasks it delegated to other machines. The history keeps them to one line:
// an agent's row is its harness's circle (`agent-stack.tsx`), its title, where it runs and, on the reply's row alone, how
// long they took. One agent is that row alone; several sit under one row led by a stack of their circles that counts them
// ("3 agents · 1 failed, 2 done · 4m 10s"), closed by default, opening to a row each. A press on an agent's row opens its
// own view in the panels (a subagent's panel, or the delegated session read-only, `panels/delegated.tsx`), where its
// steps, its report and the agents it started are: never inline, so a reply of many agents does not bury its own words.
// A terminal has no panels: there the row opens in place onto those, a level in.
// One component draws an agent at any depth (`AgentRow`); the rows, the subagent panel and the launcher read one tree
// (`agentTree`, `agents.ts`).
//
// What only the user can answer (a delegated agent's question or approval, on its machine) never hides behind the
// disclosure: it shows under the row, answered on that machine's host. The delegating agent neither sees nor grants it.
//
// Axes: input decides heights (the row token: a finger's target after a touch) and hover; state decides the rest; a
// level indents on the steps' hairline, three levels at most, deeper ones keep the last indent and say their level to a
// screen reader. Only what is open is built, and a row reads the clock only while its agent runs.
import { cleanup, computed, effect, Text, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { isToolUIPart } from "ai";
import type { Host } from "../host";
import type { QuestionState } from "../harness/question";
import { type AgentPart, type SubagentRun, type ToolPart } from "../host/messages";
import { openPanel, type Panel } from "../panels";
import { opensPanels } from "./file-actions";
import { Icon } from "../ui/glyph";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { type } from "../ui/type";
import { active, type AgentNode, type AgentStatus, flatten, groupSpoken, groupTitle, span, statusTable, tally, type Tone } from "./agents";
import { AgentAvatar, AgentStack, type Avatar } from "./agent-stack";
import { disclosure } from "./disclosure";
import { QuestionCard } from "./question";
import { machineOf } from "./remotes";
import { Row, type Tone as RowTone } from "./row";
import { agentsOf, said } from "./runs";
import { runningSince } from "../ui/time";
import { ToolScope, useChatLease, useRunLease } from "./scope";
import { isTool, type Segment, sameSegments, segments } from "./segments";
import { ToolRow } from "./tool-row";
import { compact as tokens, dollars } from "./usage";
import { Work } from "./work";
import * as icon from "../ui/icon";

/** The deepest level a row indents to; below it a row keeps that indent and names its level to a screen reader. */
export const indentLevels = 3;

/** Each tone's ink, for every view that colors a status. */
export const toneClass: Record<Tone, string> = { muted: "text-muted-foreground", warn: "text-warn", danger: "text-destructive", up: "text-up" };

/** In a box an inline icon wide, so titles after marks of different optical sizes line up. A shape as well as a tone, so color is never the only cue; running, the one status that moves, spins. */
export function AgentMark(props: { status: AgentStatus }) {
  const facts = () => statusTable[props.status];
  return (
    <View style={{ width: iconSize.inline, height: iconSize.inline }} class="shrink-0 items-center justify-center overflow-hidden">
      <If when={facts().icon} else={<Spinner size={iconSize.inline} label={statusTable.running.label} />}>
        {(icon) => <Icon icon={icon()} size={iconSize.inline} class={toneClass[facts().mark]} />}
      </If>
    </View>
  );
}

/** The panel that opens an agent: a delegated run's session on its machine, else the subagent's own. */
export function panelOf(agent: Pick<AgentNode, "id" | "machine" | "title" | "run">, turn?: () => SubagentRun["message"][]): Panel {
  const remote = agent.run.info?.origin === "delegated" ? agent.run.info.remote : undefined;
  return remote
    ? { kind: "delegated", toolCallId: agent.id, hostId: remote.hostId, sessionId: remote.sessionId, title: agent.title }
    : { kind: "subagent", toolCallId: agent.id, turn: turn?.() };
}

/** Tokens and cost, and where they were spent ("12.4k tokens · $0.31 on studio"). */
function usageOf(node: AgentNode) {
  const said = [node.tokens ? `${tokens(node.tokens)} tokens` : "", node.costUsd ? dollars(node.costUsd) : ""].filter(Boolean).join(" · ");
  return said ? (node.machine ? `${said} on ${node.machine.name}` : said) : undefined;
}

/** A status's tone on a row: what asks the user or went out of reach warns, a failure is destructive, the rest is quiet. */
const rowTone = (status: AgentStatus): RowTone => {
  const text = statusTable[status].text;
  return text === "danger" || text === "warn" ? text : "muted";
};

/** An agent's circle: who runs it, tinted when it failed or waits on the user. */
const avatarOf = (node: AgentNode): Avatar => ({ harness: node.harness, status: node.status });

/** What a row says beside its title: a word only when the agent is neither running (its title shimmers) nor done,
 * where it runs, how many it started (their rows are in its panel), and, on the reply's own row alone, how long it took. */
const statusLine = (node: AgentNode, took?: string, under?: number) =>
  [node.status === "running" || node.status === "done" ? "" : statusTable[node.status].label, node.machine ? `on ${node.machine.name}` : "", under ? `${under} under it` : "", took ?? ""].filter(Boolean).join(" · ");

/** A run's steps as its row shows them: a call that waits for approval is the main agent's to show (`atoms`), once. */
const workOf = (segment: Segment) => {
  if (segment.kind !== "work") return undefined;
  const steps = segment.steps.filter((step) => !(isTool(step) && step.state === "approval-requested"));
  return steps.length ? { key: segment.key, steps } : undefined;
};

/** What an agent's row opens to where no panel can show it (a terminal): its own steps, the line it says now, what it
 * used, and the agents it started. */
function AgentDetail(props: { node: AgentNode; shown: () => boolean }) {
  const scope = ToolScope();
  const steps = computed<Segment[]>((before) => segments(props.node.run.message.parts, props.node.id, before), { equals: sameSegments });
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => (scope ? scope.host.approve(scope.session, approvalId, decision) : Promise.resolve());
  return (
    <>
      <Each of={steps()} key={(segment) => segment.key}>
        {(segment) => <If when={workOf(segment())}>{(work) => <Work id={work().key} steps={work().steps} onApprove={approve} />}</If>}
      </Each>
      <If when={props.node.detail}>
        {(said) => <Text class={`line-clamp-2 ${type.body} ${props.node.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{said()}</Text>}
      </If>
      <If when={usageOf(props.node)}>{(usage) => <Text class={`${type.meta} tabular-nums text-muted-foreground`}>{usage()}</Text>}</If>
      <Each of={props.node.children} key={(child) => child.id}>
        {(child) => <AgentRow node={child()} shown={props.shown} />}
      </Each>
    </>
  );
}

/**
 * An agent's row. Where the panels are, a press opens the agent's own view there (its steps, its report, the agents it
 * started): the history keeps one line per agent, never its steps. In a terminal, which has no panels, it opens in place.
 * `took` is the reply's own row's alone: a row inside a group says no time, its group's line does.
 */
function AgentRow(props: { node: AgentNode; onOpen?: (node: AgentNode) => void; announce?: boolean; took?: string; mark?: JSX.Element; shown?: () => boolean }) {
  const scope = ToolScope();
  const choices = disclosure(scope);
  const node = () => props.node;
  const key = () => `agent:${node().id}`;
  const open = () => choices.opened(key()) ?? false;
  // Its steps stream to a mirror while the row is open and on screen (a row inside one that is closed is not); the detail stays built
  // after a close, so the lease is the row's, not the detail's. A press that looks near follows the run a moment ahead of it.
  // Read through computeds that equality cuts: the node is a new object as its run streams, and a lease that let go and took hold
  // again with each would ask the host to resume the chat again and again.
  const leased = computed(() => open() && !props.onOpen && (props.shown?.() ?? true));
  const run = computed(() => node().id);
  if (scope) useRunLease(() => scope.host, () => scope.session, run, leased);
  // A page of history holds a run's last step only: opening the row reads the rest.
  effect(() => {
    if (open()) untracked(() => scope?.openRun?.(node().id));
  });
  let prewarm: (() => void) | undefined;
  let prewarmed: ReturnType<typeof setTimeout> | undefined;
  const release = () => (clearTimeout(prewarmed), prewarm?.(), (prewarm = undefined));
  cleanup(release);
  const ahead = () => {
    if (!scope || prewarm || leased()) return;
    prewarm = scope.host.retainRun?.(scope.session, node().id);
    prewarmed = setTimeout(release, prewarmHold);
  };
  const level = () => node().depth + 1;
  const spoken = () =>
    [
      statusTable[node().status].spoken,
      node().machine ? `on ${node().machine?.name}` : "",
      node().below.length ? `${node().below.length} under it` : "",
      node().depth >= indentLevels ? `level ${level()}` : "",
      props.onOpen ? "opens in a panel" : "",
    ].filter(Boolean).join(", ");
  return (
    <Row
      icon={icon.agent}
      mark={props.mark ?? <AgentAvatar {...avatarOf(node())} />}
      title={node().title}
      label={`Agent ${node().title}`}
      description={spoken()}
      announce={props.announce}
      status={statusLine(node(), props.took, props.onOpen && !props.mark ? node().below.length : 0)}
      tone={rowTone(node().status)}
      running={node().status === "running"}
      indent={node().depth < indentLevels ? "avatar" : "flat"}
      onPress={props.onOpen && (() => props.onOpen?.(node()))}
      detail={() => <AgentDetail node={node()} shown={leased} />}
      onIntent={ahead}
      open={open()}
      onToggle={() => choices.choose(key(), !open())}
    />
  );
}

/** Ms a run stays followed after a press looked near it: long enough to open the row, short enough that a pass over it costs nothing. */
const prewarmHold = 4000;

type Pending = { question?: { id: string; state: QuestionState }; call?: ToolPart };

/** What the child on its machine waits on the user for, answered there: its pending question or approval, read from its own reply. */
function RemotePending(props: { host: Host; session: string; kind: "question" | "approval"; machine: string }) {
  useChatLease(() => props.host, () => props.session);
  const pending = computed<Pending | undefined>(() => {
    const reply = props.host.chat(props.session).messages.findLast((message) => message.role === "assistant");
    const parts: AgentPart[] = reply?.parts ?? [];
    if (props.kind === "question") {
      const asked = parts.findLast((part) => part.type === "data-question" && part.data.status === "pending");
      return asked?.type === "data-question" && asked.id ? { question: { id: asked.id, state: asked.data } } : undefined;
    }
    const call = parts.find((part) => isToolUIPart(part) && part.state === "approval-requested");
    return call && isToolUIPart(call) ? { call } : undefined;
  }, { equals: (a, b) => a?.call === b?.call && a?.question?.id === b?.question?.id && a?.question?.state === b?.question?.state });
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => void props.host.approve(props.session, approvalId, decision);
  return (
    <ToolScope.Provider value={{ host: props.host, session: props.session }}>
      <If when={pending()} else={<Text class={`${type.meta} text-muted-foreground`}>{`Reading it from ${props.machine}…`}</Text>}>
        {(found) => (
          <If when={found().question} else={<If when={found().call}>{(call) => <ToolRow part={call()} onApprove={approve} />}</If>}>
            {(question) => <QuestionCard id={question().id} state={question().state} />}
          </If>
        )}
      </If>
    </ToolScope.Provider>
  );
}

/** A blocked delegated agent's ask, under its group: who asks, then the question or approval, answered on its machine. */
export function Blocked(props: { agent: AgentNode }) {
  const scope = ToolScope();
  const remote = () => props.agent.run.info?.remote;
  const kind = () => props.agent.run.info?.blocked ?? "question";
  const machine = () => remote()?.machineName ?? "its machine";
  const target = computed(() => {
    const at = remote();
    const { host, reach } = at ? machineOf(scope?.host, at.hostId) : { host: undefined, reach: "unlisted" };
    return at?.sessionId && host && reach === "connected" ? { host, session: at.sessionId } : undefined;
  }, { equals: (a, b) => a?.host === b?.host && a?.session === b?.session });
  const said = () => `${props.agent.title} on ${machine()} ${kind() === "approval" ? "needs your approval" : "asks"}`;
  return (
    <View role="group" accessibilityLabel={said()} class="gap-1">
      <Text class={`${type.meta} text-muted-foreground`}>{said()}</Text>
      <If when={target()} else={<Text class={`${type.meta} text-warn`}>{`${machine()} can't be reached now. It waits there until it can.`}</Text>}>
        {(at) => <RemotePending host={at().host} session={at().session} kind={kind()} machine={machine()} />}
      </If>
    </View>
  );
}

const flats = new WeakMap<readonly AgentNode[], { everyone: AgentNode[]; statuses: AgentStatus[] }>();
/** Every agent of a forest and their statuses, listed once per forest. */
function flat(forest: readonly AgentNode[]) {
  let found = flats.get(forest);
  if (!found) {
    const everyone = flatten(forest);
    flats.set(forest, (found = { everyone, statuses: everyone.map((node) => node.status) }));
  }
  return found;
}

/** The agents a reply started (`ids`, in order); `id` keeps the disclosure's choice in the session. One agent is its own
 * row; several sit under one that counts them. */
export function AgentsRow(props: { id: string; ids: string[] }) {
  const scope = ToolScope();
  const forest = agentsOf(scope, () => props.ids);
  // The forest keeps its nodes while they are unchanged, so what is read of it once per forest serves every binding of the row.
  const everyone = () => flat(forest()).everyone;
  const statuses = () => flat(forest()).statuses;
  const choices = disclosure(scope);
  const open = () => choices.opened(props.id) ?? false;
  const titles = () => everyone().map((agent) => agent.title);
  // While any agent runs, the span ends now and counts from the earliest start: it wakes when that count's text changes.
  const took = () => {
    const runs = everyone().map((agent) => ({ startedAt: agent.startedAt, endedAt: agent.endedAt, active: active(agent.status) }));
    const starts = runs.flatMap((run) => (run.startedAt === undefined ? [] : [run.startedAt]));
    return said(span(runs, starts.length && runs.some((run) => run.active) ? runningSince(Math.min(...starts)) : 0));
  };
  const blocked = () => everyone().filter((agent) => agent.status === "blocked" && agent.origin === "delegated");
  // A run a page of history holds only a preview of is read whole first: the panel takes the reply's steps as they are when it opens.
  const opened = async (here: NonNullable<typeof scope>, agent: AgentNode) => {
    await here.openRun?.(agent.id);
    openPanel(here.host, here.session, panelOf(agent, here.rowMessages));
  };
  const openAgent = () => (scope && opensPanels(scope) ? (agent: AgentNode) => void opened(scope, agent) : undefined);
  const single = () => (forest().length === 1 ? forest()[0] : undefined);
  // Every agent of the reply, those under the first ones too: several are a stack of their harnesses' circles.
  const stack = () => <AgentStack agents={everyone().map(avatarOf)} />;
  // What waits on the user warns in the count; a failure marks the row, and its own row says it in red.
  const tone = (): RowTone => (statuses().some((status) => rowTone(status) === "warn") ? "warn" : "muted");
  return (
    <If when={everyone().length}>
      <View class="gap-2">
        <If
          when={single()}
          else={
            <Row
              icon={icon.agent}
              mark={stack()}
              title={groupTitle(titles())}
              label={groupSpoken(titles(), statuses())}
              announce
              status={[tally(statuses()), took() ?? ""].filter(Boolean).join(" · ")}
              tone={tone()}
              running={statuses().includes("running") && !open()}
              indent="avatar"
              detail={() => (
                <Each of={forest()} key={(agent) => agent.id}>
                  {(agent) => <AgentRow node={agent()} onOpen={openAgent()} shown={open} />}
                </Each>
              )}
              open={open()}
              onToggle={() => choices.choose(props.id, !open())}
            />
          }
        >
          {(agent) => <AgentRow node={agent()} onOpen={openAgent()} announce took={took()} mark={everyone().length > 1 ? stack() : undefined} />}
        </If>
        <Each of={blocked()} key={(agent) => agent.id}>
          {(agent) => <Blocked agent={agent()} />}
        </Each>
      </View>
    </If>
  );
}
