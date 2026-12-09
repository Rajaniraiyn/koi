// A reply's agents as one row: its own subagents, what they started in turn, and the tasks it delegated to other machines,
// under one disclosure that reads "3 agents · 2 running, 1 blocked · 4m 10s", closed by default, opening to a card per
// agent. A card names the agent, where it runs ("on studio", with the machine's mark), what it says now (its progress
// while it runs, else its result or error, one line), how long it took and what it used, and opens the agent: a
// subagent's panel, or the delegated session read-only (`panels/delegated.tsx`). An agent that started others has its
// own disclosure (closed): its card says how those stand ("2 blocked, 1 running") and opens to the same cards, a level in.
// One component draws a node at any depth (`AgentCard`); the root row, the subagent panel and the launcher read one tree
// (`agentTree`, `agents.ts`).
//
// What only the user can answer (a delegated agent's question or approval, on its machine) never hides behind the
// disclosure: it shows under the row, answered on that machine's host. The delegating agent neither sees nor grants it.
//
// Axes: space decides the card's shape (under `narrow`'s width of the row's own `@container`, the status, machine
// and usage stack under the title, and the heading's tally goes under its title) and how far a level indents (three
// levels at most; deeper ones keep the last indent and say their level in a chip, so a narrow pane stays usable); input
// decides heights (`row` is a finger's 44 pt after a touch, `lib/input.ts` drives the token) and hover fills
// (`states.hover`); state decides the rest. Only what is open is built (a closed disclosure holds no cards), and a card
// reads the clock only while its agent runs.
import { computed, Text, View } from "nsh";
import { Button as Pressable, Collapsible } from "nsh/base";
import { isToolUIPart } from "ai";
import type { Host } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import type { QuestionState } from "../harness/question";
import { type AgentPart, type SubagentRun, type ToolPart } from "../host/messages";
import { openPanel, type Panel } from "../panels";
import { Glyph, Icon } from "../ui/glyph";
import { iconSize, row } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import { active, type AgentNode, type AgentStatus, flatten, groupSpoken, groupTitle, machineMark, span, statusesOf, statusTable, tallyParts, type Tone } from "./agents";
import { disclosure, reveals } from "./disclosure";
import { QuestionCard } from "./question";
import { machineOf } from "./remotes";
import { agentsOf, elapsed, ticking, tookOf } from "./runs";
import { ToolScope, useChatLease } from "./scope";
import { ToolRow } from "./tool-row";
import { compact as tokens, dollars } from "./usage";
import * as icon from "../ui/icon";

/** The deepest level a card indents to; below it a card keeps that indent and names its level. */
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

/** Overlapping marks of who runs the agents: one per harness or machine, three at most and a count of the rest. Silent to a screen reader: the row's name says it. */
function Avatars(props: { agents: readonly AgentNode[] }) {
  const unique = () => [...new Set(props.agents.map((agent) => (agent.machine ? machineMark(agent.machine.os).icon : agent.harness ? harnessIcon(agent.harness) : icon.agent)))];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" class="shrink-0 flex-row items-center">
      <Each of={unique().slice(0, 3)} key={(icon) => icon}>
        {(icon, index) => (
          <View class={`size-5 items-center justify-center rounded-full border-(length:--hairline) border-border bg-muted ${index() ? "-ml-1.5" : ""}`}>
            <Icon icon={icon()} size={iconSize.mark} class="text-foreground/80" />
          </View>
        )}
      </Each>
      <If when={unique().length > 3}>
        <Text class={`ml-1 ${type.meta} tabular-nums text-muted-foreground`}>{`+${unique().length - 3}`}</Text>
      </If>
    </View>
  );
}

/** "2 blocked, 1 running", each part toned by its status's count tone (blocked amber, failed red, the rest quiet). */
function Tally(props: { statuses: readonly AgentStatus[]; class?: string }) {
  return (
    <Text class={`line-clamp-1 shrink text-xs text-muted-foreground ${props.class ?? ""}`}>
      <Each of={tallyParts(props.statuses)} key={(part) => part.status}>
        {(part, index) => <Text class={toneClass[statusTable[part().status].count]}>{`${index() ? ", " : ""}${part().text}`}</Text>}
      </Each>
    </Text>
  );
}

/** The classes of a narrow agents row (under nsh.json's `narrow` container size, 360 points, of its own `@container`):
 * what shows beside a title in a wide one goes under it, and the line under the title stacks. */
const narrow = {
  hide: "@max-narrow:hidden",
  show: "hidden @max-narrow:flex",
  column: "@max-narrow:flex-col @max-narrow:items-stretch @max-narrow:gap-0.5",
};

/**
 * An agent and, in a disclosure of its own, the agents it started: this card at every depth. Pressing the card opens the
 * agent; the chevron opens what is under it. Closed, the card says how those stand.
 */
function AgentCard(props: { node: AgentNode; onOpen: (node: AgentNode) => void }) {
  const scope = ToolScope();
  const choices = disclosure(scope);
  const node = () => props.node;
  const going = () => active(node().status);
  const now = ticking(going);
  const took = () => tookOf(node(), now());
  const status = () => statusTable[node().status];
  const where = () => node().machine && machineMark(node().machine?.os);
  const key = () => `agent:${node().id}`;
  const open = () => choices.opened(key()) ?? false;
  // Built the first time it opens, and kept: a closed card holds nothing of what is under it.
  const built = computed<boolean>((was) => was || open());
  const spoken = () => [status().spoken, node().machine ? `on ${node().machine?.name}` : "", node().detail ?? "", node().below.length ? `${node().below.length} under it` : ""].filter(Boolean).join(", ");
  const meta = "text-xs tabular-nums text-muted-foreground";
  // Shown once per card: beside the title, or (in a narrow row, `narrow`) first in the line under it.
  const statusLine = (where: string) => (
    <View class={`shrink-0 flex-row items-center gap-1.5 ${where}`}>
      <Text class={`text-xs ${toneClass[status().text]}`}>{status().label}</Text>
      <If when={took()}>{(time) => <Text class={meta}>{time()}</Text>}</If>
    </View>
  );
  const level = () => node().depth + 1;
  return (
    <Collapsible
      reveal={reveals()}
      open={open()}
      content={
        <If when={built()}>
          {/* Three levels of indent at most: a deeper card sits at the last one and says its level. */}
          <View accessibilityLabel={`Under ${node().title}`} class={`gap-1 pt-1 ${node().depth < indentLevels ? "ps-3" : ""}`}>
            <Each of={node().children} key={(child) => child.id}>
              {(child) => <AgentCard node={child()} onOpen={props.onOpen} />}
            </Each>
          </View>
        </If>
      }
    >
      <View class="flex-row items-stretch">
        <Pressable
          accessibilityLabel={`Open ${node().title}`}
          accessibilityDescription={spoken()}
          onPress={() => props.onOpen(node())}
          class={`${row} -mx-1.5 min-w-0 flex-1 justify-center gap-0.5 rounded-(--radius-control) px-1.5 py-1 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
        >
          <View class="flex-row items-center gap-2">
            <AgentMark status={node().status} />
            <Text class="line-clamp-1 min-w-0 flex-1 text-sm text-foreground">{node().title}</Text>
            <If when={node().depth > indentLevels}>
              <Text accessibilityLabel={`Level ${level()}`} class={`shrink-0 rounded-full border-(length:--hairline) border-border px-1.5 ${meta}`}>{`L${level()}`}</Text>
            </If>
            {statusLine(narrow.hide)}
          </View>
          <View class={`flex-row flex-wrap items-center gap-x-3 ps-6 ${narrow.column}`}>
            {statusLine(narrow.show)}
            <If when={where()}>
              {(mark) => (
                <View class="flex-row items-center gap-1">
                  <Icon icon={mark().icon} size={iconSize.mark} label={mark().name} class="text-muted-foreground" />
                  <Text class={`line-clamp-1 ${meta}`}>{`on ${node().machine?.name ?? ""}`}</Text>
                </View>
              )}
            </If>
            <If when={usageOf(node())}>{(usage) => <Text class={`line-clamp-1 ${meta}`}>{usage()}</Text>}</If>
          </View>
          <If when={node().detail}>
            {(detail) => <Text class={`line-clamp-1 ps-6 text-xs ${node().status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{detail()}</Text>}
          </If>
          <If when={node().children.length && !open()}>
            <View class="flex-row items-center gap-1.5 ps-6">
              <Text class={`${meta} shrink-0`}>{`${node().below.length} under it`}</Text>
              <Tally statuses={node().below} />
            </View>
          </If>
        </Pressable>
        <If when={node().children.length}>
          <Pressable
            accessibilityLabel={`${open() ? "Hide" : "Show"} the ${node().below.length === 1 ? "agent" : "agents"} under ${node().title}`}
            accessibilityState={{ expanded: open() }}
            onPress={() => choices.choose(key(), !open())}
            class={`${row} min-w-(--row) items-center justify-center rounded-(--radius-control) ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
          >
            <Glyph icon={open() ? icon.chevronDown : icon.chevronRight} role="mark" class="text-muted-foreground" />
          </Pressable>
        </If>
      </View>
    </Collapsible>
  );
}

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

/** The agents a reply started (`ids`, in order); `id` keeps the disclosure's choice in the session. */
export function AgentsRow(props: { id: string; ids: string[] }) {
  const scope = ToolScope();
  const forest = agentsOf(scope, () => props.ids);
  const everyone = computed(() => flatten(forest()), { equals: (a, b) => a.length === b.length && a.every((node, index) => node === b[index]) });
  // Apart from what reads the clock: it ticks while any agent is active.
  const statuses = computed(() => statusesOf(forest()), { equals: (a, b) => a.length === b.length && a.every((each, index) => each === b[index]) });
  const now = ticking(() => statuses().some(active));
  const choices = disclosure(scope);
  const open = () => choices.opened(props.id) ?? false;
  const built = computed<boolean>((was) => was || open());
  const titles = () => everyone().map((agent) => agent.title);
  const took = () => {
    const ms = span(everyone().map((agent) => ({ startedAt: agent.startedAt, endedAt: agent.endedAt, active: active(agent.status) })), now());
    return ms === undefined ? undefined : elapsed(Math.floor(ms / 1000));
  };
  const blocked = () => everyone().filter((agent) => agent.status === "blocked" && agent.origin === "delegated");
  const openAgent = (agent: AgentNode) => scope && openPanel(scope.host, scope.session, panelOf(agent, scope.rowMessages));
  const summary = (where: string) => (
    <View class={`min-w-0 shrink flex-row items-center gap-1.5 ${where}`}>
      <Tally statuses={statuses()} />
      <If when={took()}>{(time) => <Text class="shrink-0 text-xs tabular-nums text-faint">{time()}</Text>}</If>
    </View>
  );
  return (
    <If when={everyone().length}>
      <View class="@container gap-2">
        <Collapsible
          reveal={reveals()}
          open={open()}
          content={
            <If when={built()}>
              <View accessibilityLabel="Agents" class="gap-1 pt-1 ps-3">
                <Each of={forest()} key={(agent) => agent.id}>
                  {(agent) => <AgentCard node={agent()} onOpen={openAgent} />}
                </Each>
              </View>
            </If>
          }
        >
          <Pressable
            accessibilityLabel={groupSpoken(titles(), statuses())}
            accessibilityState={{ expanded: open() }}
            accessibilityLiveRegion="polite"
            onPress={() => choices.choose(props.id, !open())}
            class={`group ${row} -mx-1.5 justify-center gap-0.5 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
          >
            <View class="flex-row items-center gap-2">
              <Avatars agents={everyone()} />
              <Text class={`line-clamp-1 min-w-0 shrink text-sm text-muted-foreground ${hover("group-hover:text-foreground")}`}>{groupTitle(titles())}</Text>
              {summary(narrow.hide)}
              <Glyph icon={open() ? icon.chevronDown : icon.chevronRight} role="mark" class="shrink-0 text-muted-foreground" />
            </View>
            {summary(`ps-7 ${narrow.show}`)}
          </Pressable>
        </Collapsible>
        <Each of={blocked()} key={(agent) => agent.id}>
          {(agent) => <Blocked agent={agent()} />}
        </Each>
      </View>
    </If>
  );
}
