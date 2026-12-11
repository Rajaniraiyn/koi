// A delegated task's session, on the machine that runs it, read-only beside the conversation that delegated it (a page
// of its own on a phone, as every panel is there). Its transcript lives only on that machine: this reads it live through
// the machine's host, never copies it. No composer: the user follows it, answers what it asks (its question or approval
// is answered on its machine, as in its own conversation); a nested agent's task goes back to that agent ("Open parent").
// Until the machine takes the task it says so; when the machine is gone or given up on, it shows what the run's record
// last said instead of waiting forever.
import { computed, List, Text, View } from "nsh";
import { z } from "zod";
import { followLink, type OnLink } from "../app/links";
import { AgentAvatar, avatarSize } from "../conversation/agent-stack";
import { ancestors, machineMark, statusTable } from "../conversation/agents";
import { turnClock } from "../conversation/clock";
import { Prompt, Words } from "../conversation/message";
import { follow } from "../conversation/position";
import { machineOf } from "../conversation/remotes";
import { agentOf, sessionAgents, tookOf } from "../conversation/runs";
import { ToolScope, useChatLease } from "../conversation/scope";
import { TurnReply } from "../conversation/turn";
import { sameTurns, type Turn, turnsOf } from "../conversation/turns";
import { WakeDivider } from "../conversation/wake";
import { busy, type Host } from "../host";
import { wakeOf } from "../host/messages";
import { Button } from "../ui/button";
import { Empty } from "../ui/empty";
import { Icon } from "../ui/glyph";
import { iconSize } from "../ui/scale";
import { type } from "../ui/type";
import { definePanel, type Where } from "./kind";
import { openParent } from "./parent";
import * as icon from "../ui/icon";

/** The run (`toolCallId`, in the delegating session) and where it is: its machine and its session there, as known when opened (the run's record, read live, goes first). */
type DelegatedData = { kind: "delegated"; toolCallId: string; hostId: string; sessionId?: string; title?: string };

/** The child's turns as its own conversation draws them, minus the composer. */
function Transcript(props: { host: Host; session: string; workspace: string }) {
  useChatLease(() => props.host, () => props.session);
  const chat = () => props.host.chat(props.session);
  const turns = computed<Turn[]>((before) => turnsOf(chat().messages, before), { equals: sameTurns });
  const working = () => busy(chat().status);
  const seconds = turnClock(() => chat().messages, working, () => props.session);
  const lastKey = () => turns().at(-1)?.key;
  // One scan of the session list for every row, waking rows only when the answer changes.
  const waiting = computed(() => !!props.host.sessions().find((session) => session.id === props.session)?.waiting);
  const scope = { host: props.host, session: props.session };
  const approve = (approvalId: string, decision: Parameters<Host["approve"]>[2]) => void props.host.approve(props.session, approvalId, decision);
  const followIn: OnLink = (url, modifiers) => void followLink(props.host, props.workspace, url, { modifiers });
  return (
    <If when={turns().length} else={<Empty icon={icon.delegation} title="No activity yet" detail="Its work shows here as it goes." />}>
      <ToolScope.Provider value={scope}>
        <List
          each={turns()}
          keyExtractor={(turn) => turn.key}
          initialScrollAtEnd
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: follow }}
          estimatedItemSize={240}
          contentStyle={{ paddingTop: 16, paddingBottom: 16, gap: 24 }}
          accessibilityLabel="Delegated session"
          class="flex-1"
        >
          {(turn) => {
            const last = () => turn().key === lastKey();
            return (
              <ToolScope.Provider value={{ ...scope, rowMessages: () => turn().messages }}>
                <View class="w-full gap-4 px-4">
                  <If when={turn().messages[0]?.role === "user" ? turn().messages[0] : undefined}>{(prompt) => <Prompt message={prompt()} />}</If>
                  <If when={wakeOf(turn().messages[0])}>{(wake) => <WakeDivider wake={wake()} />}</If>
                  <TurnReply
                    turn={turn()}
                    live={working() && last()}
                    waiting={waiting()}
                    seconds={last() ? seconds() : 0}
                    onHide={() => {}}
                    onApprove={approve}
                    onLink={followIn}
                  />
                </View>
              </ToolScope.Provider>
            );
          }}
        </List>
      </ToolScope.Provider>
    </If>
  );
}

/** What the run's record last said: its result, its progress, its error. */
function Stored(props: { result?: string; summary?: string; error?: string }) {
  return (
    <View class="gap-2 px-4 pb-4">
      <If when={props.result ?? props.summary}>{(said) => <Words words={{ text: said(), streaming: false }} />}</If>
      <If when={props.error}>{(error) => <Text class={`${type.body} text-destructive`}>{error()}</Text>}</If>
    </View>
  );
}

export function DelegatedPanel(props: Where & { panel: DelegatedData }) {
  useChatLease(() => props.host, () => props.session);
  const messages = () => (props.session ? props.host.chat(props.session).messages : []);
  // The agent as every surface reads it: from the session's runs by id (its status says too when its machine cannot be reached).
  const { forest, node } = agentOf(() => (props.session ? { host: props.host, session: props.session } : undefined), () => props.panel.toolCallId, () => props.workspace);
  const parent = () => {
    const found = node();
    return found && ancestors(forest(), found)[0];
  };
  const info = () => node()?.run.info;
  const hostId = () => info()?.remote?.hostId ?? props.panel.hostId;
  const sessionId = () => info()?.remote?.sessionId ?? props.panel.sessionId;
  // The same answer the card reads (`agentContext`): where the run is, from the session's own host.
  const where = computed(() => machineOf(props.host, hostId()), { equals: (a, b) => a.host === b.host && a.reach === b.reach });
  const machine = () => info()?.remote?.machineName ?? where().host?.name ?? "The machine";
  const mark = () => machineMark(info()?.remote?.os);
  const status = () => node()?.status;
  const took = () => {
    const found = node();
    return found && tookOf(found);
  };
  const title = () => node()?.title ?? props.panel.title ?? "Delegated task";
  const target = computed(() => {
    const { host, reach } = where();
    const session = sessionId();
    return session && host && reach === "connected" && status() !== "unreachable" ? { host, session } : undefined;
  }, { equals: (a, b) => a?.host === b?.host && a?.session === b?.session });
  const place = () => [`on ${machine()}`, mark().name, took()].filter(Boolean).join(" · ");
  return (
    <View class="flex-1">
      {/* One line for who it is and the way back, one for where it runs and how long it took. */}
      <View accessibilityLiveRegion="polite" class="gap-0.5 border-b-(length:--hairline) border-border px-4 py-2">
        <View class="flex-row items-center gap-2">
          <AgentAvatar harness={node()?.harness} status={status()} />
          <Text role="header" class={`line-clamp-2 min-w-0 flex-1 ${type.body} font-medium text-foreground`}>{title()}</Text>
          <If when={status()}>{(now) => <Text class={`shrink-0 ${type.meta} text-muted-foreground`}>{statusTable[now()].label}</Text>}</If>
          {/* Only for a task a nested agent delegated: a top-level one's parent is the conversation beside it. */}
          <If when={parent()}>
            {(found) => <Button label="Open parent" variant="ghost" size="small" class="shrink-0" onPress={() => openParent(props, found())} />}
          </If>
        </View>
        {/* Under the title: past the circle and the line's gap (`gap-2`). */}
        <View style={{ paddingStart: avatarSize() + 8 }} class="flex-row items-center gap-2">
          <Icon icon={mark().icon} size={iconSize.mark} class="text-muted-foreground" />
          <Text class={`min-w-0 shrink ${type.meta} tabular-nums text-muted-foreground`}>{place()}</Text>
        </View>
      </View>
      <If
        when={target()}
        else={
          <If
            when={status() === "unreachable" || (where().reach === "unlisted" && sessionId())}
            else={
              <Empty icon={icon.waiting} title={`Waiting for ${machine()}`} detail={`It starts once ${machine()} takes the task.`}>
                <If when={info()?.prompt}>{(prompt) => <Text class={`line-clamp-6 text-center ${type.meta} text-muted-foreground`}>{prompt()}</Text>}</If>
              </Empty>
            }
          >
            <View class="flex-1">
              <Empty icon={icon.disconnected} title={status() === "unreachable" ? `${machine()} can't be reached` : `Not connected to ${machine()}`} detail={info()?.result || info()?.summary || info()?.error ? "This is what it last reported." : "It has reported nothing yet."} />
              <Stored result={info()?.result} summary={info()?.summary} error={info()?.error} />
            </View>
          </If>
        }
      >
        {(at) => <Transcript host={at().host} session={at().session} workspace={props.workspace} />}
      </If>
    </View>
  );
}

export const delegatedPanel = definePanel<DelegatedData>({
  kind: "delegated",
  name: "Delegated task",
  icon: icon.delegation,
  // One run is one session on its machine, from before the machine took it (no session yet) to its end.
  id: (panel) => panel.toolCallId,
  title: (panel) => panel.title ?? "Delegated task",
  data: z.object({ kind: z.literal("delegated"), toolCallId: z.string(), hostId: z.string(), sessionId: z.string().optional(), title: z.string().optional() }),
  follows: () => true,
  Content: DelegatedPanel,
  // Latest first.
  suggest(where) {
    const session = where.session;
    if (!session) return undefined;
    const nodes = sessionAgents({ host: where.host, session }, where.workspace);
    return {
      title: "Delegated tasks",
      rows: nodes.filter((node) => node.origin === "delegated").reverse().flatMap((node) => {
        const remote = node.run.info?.remote;
        if (!remote) return [];
        return [{ id: node.id, icon: machineMark(remote.os).icon, title: node.title, detail: `${statusTable[node.status].label} · ${remote.machineName}`, panel: { kind: "delegated" as const, toolCallId: node.id, hostId: remote.hostId, sessionId: remote.sessionId, title: node.title } }];
      }),
    };
  },
});
