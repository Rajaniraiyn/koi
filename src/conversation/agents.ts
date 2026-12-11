// The agents of a conversation as one tree. A subagent's run records the run that started it (`parentRunId`); a delegated
// task is a run of the agent that delegated it. `agentTree` reads those records into `AgentNode`s, and everything that shows
// agents (a reply's row, a subagent's panel, the delegated panel, the wake divider, the launcher's list) reads the nodes: no
// other code works out a run's status, name, place, counts or time. A run is found by its id in the session's `RunIndex`
// (never in the window of replies a caller holds), so every surface reads the same record and the same node. Pure: what
// the records say, never how it is drawn (`agents-row.tsx` draws it).
//
// A delegated run is a session on another machine; its record (`data-subagent`, `origin: "delegated"`) is kept current by
// the host that follows it, so it is never "lost" the way a native background run whose channel went can be. What the
// record says about its link and the user's part decides its status:
//
//   record             | remote.sessionId | blocked  | link          | status
//   running            | —                | —        | —             | queued       (the machine has not taken it)
//   running            | any              | set      | any           | blocked      (it waits on the user; first)
//   running            | any              | —        | offline       | unreachable  (shows the stored result)
//   running            | any              | —        | reconnecting  | waiting
//   running            | set              | —        | —             | running
//   done/failed/stopped| any              | any      | any           | as recorded
//
// The link outranks "queued": a task the machine never took while it cannot be reached is unreachable, which says more.
// Native runs take the same labels: running, done, failed, stopped; one whose channel is gone (`lost`) is unreachable.
// A run under a running parent is driven as long as its parent is (what the host drives, it drives down the tree).
import { isToolUIPart } from "ai";
import type { Agent } from "../host/agents";
import { runMs, runName } from "../harness/subagent";
import { type AgentPart, parentOf, type RunSource, startsSubagent, stepCalls, type SubagentRun, statusOf, type Wake } from "../host/messages";
import { stepTitle } from "./runs";
import * as icon from "../ui/icon";

const agentStatuses = ["queued", "running", "waiting", "blocked", "done", "failed", "stopped", "unreachable"] as const;
export type AgentStatus = (typeof agentStatuses)[number];

/** A tone, by what it asks of the reader; `agents-row.tsx` maps it to a color. */
export type Tone = "muted" | "warn" | "danger" | "up";

/**
 * What each status is, in one place: its words (`label`, and `spoken` for a screen reader), its mark (an icon; none: a
 * spinner, the one status that moves) and the tone of that mark, of its label and of its count in a tally (only blocked
 * and failed color a count, so a tally stays quiet), whether it still goes (its time runs), and how pressing it is
 * (the least first in a tally: what the user must act on, then what went wrong, then what goes on, then what ended well).
 */
export const statusTable: Record<AgentStatus, { label: string; spoken: string; icon?: string; mark: Tone; text: Tone; count: Tone; active: boolean; urgency: number }> = {
  blocked: { label: "Blocked", spoken: "blocked, waiting for you", icon: icon.alert, mark: "warn", text: "warn", count: "warn", active: true, urgency: 0 },
  failed: { label: "Failed", spoken: "failed", icon: icon.close, mark: "danger", text: "danger", count: "danger", active: false, urgency: 1 },
  unreachable: { label: "Unreachable", spoken: "unreachable", icon: icon.disconnected, mark: "warn", text: "warn", count: "muted", active: false, urgency: 2 },
  waiting: { label: "Waiting", spoken: "waiting to reconnect", icon: icon.waiting, mark: "warn", text: "warn", count: "muted", active: true, urgency: 3 },
  running: { label: "Running", spoken: "running", mark: "muted", text: "muted", count: "muted", active: true, urgency: 4 },
  queued: { label: "Queued", spoken: "queued, not started", icon: icon.queued, mark: "muted", text: "muted", count: "muted", active: true, urgency: 5 },
  stopped: { label: "Stopped", spoken: "stopped", icon: icon.stop, mark: "muted", text: "muted", count: "muted", active: false, urgency: 6 },
  done: { label: "Done", spoken: "done", icon: icon.check, mark: "up", text: "muted", count: "muted", active: false, urgency: 7 },
};

/** Still going: its elapsed time counts and its group says so. */
export const active = (status: AgentStatus) => statusTable[status].active;

export const isDelegated = (run: Pick<SubagentRun, "info">) => run.info?.origin === "delegated";

/**
 * A run's status. `live`: the host still drives the reply (native runs only; the host's follower drives a delegated one).
 * `reachable`: whether this device can ask the machine a delegated run is on; one that cannot, while the run still goes (and
 * waits on no one), is unreachable whatever the record last said (the connection says it sooner than the follower's record does).
 */
export function agentStatus(run: SubagentRun, live: boolean, reachable = true): AgentStatus {
  const info = run.info;
  if (info && isDelegated(run)) {
    if (info.status !== "running") return info.status;
    if (info.blocked) return "blocked";
    if (!reachable || info.link === "offline") return "unreachable";
    if (info.link === "reconnecting") return "waiting";
    return info.remote?.sessionId ? "running" : "queued";
  }
  const status = statusOf(run, live);
  return status === "lost" ? "unreachable" : status;
}

const byUrgency = agentStatuses.toSorted((a, b) => statusTable[a].urgency - statusTable[b].urgency);

/** The statuses as "1 blocked, 2 running", most pressing first. */
export function tallyParts(statuses: readonly AgentStatus[]) {
  return byUrgency.flatMap((status) => {
    const n = statuses.filter((each) => each === status).length;
    return n ? [{ status, text: `${n} ${statusTable[status].label.toLowerCase()}` }] : [];
  });
}

export const tally = (statuses: readonly AgentStatus[]) => tallyParts(statuses).map(({ text }) => text).join(", ");

/** A machine's picture and its OS's name, by the OS it reported (nsh's `platform.os` names). Every OS gets the same kind
 * of mark, the form of the machine (a desktop, a handheld), never one OS's logo beside another's generic box. */
const oses: Record<string, { icon: string; name: string }> = {
  macos: { icon: icon.desktop, name: "macOS" },
  windows: { icon: icon.desktop, name: "Windows" },
  linux: { icon: icon.desktop, name: "Linux" },
  ios: { icon: icon.phone, name: "iOS" },
  android: { icon: icon.phone, name: "Android" },
};
export const machineMark = (os?: string): { icon: string; name?: string } => (os && oses[os]) || { icon: icon.server, name: os };

/** One agent as every view shows it. `children` are the agents it started; `below` the statuses of all its descendants. */
export type AgentNode = {
  /** The tool call that started it (its run record's id). */
  id: string;
  /** The agent that started it; none: the main agent. */
  parentId?: string;
  /** 0 for the main agent's own. */
  depth: number;
  origin: "native" | "delegated";
  title: string;
  type?: string;
  model?: string;
  /** The harness that ran it (a subagent's avatar), as the reply names it. */
  harness?: Agent;
  /** Where a delegated one runs. */
  machine?: { name: string; os?: string };
  status: AgentStatus;
  blocked?: "question" | "approval";
  startedAt?: number;
  endedAt?: number;
  /** What the agent itself reported of its time, for a run with no times of its own. */
  durationMs?: number;
  tokens?: number;
  costUsd?: number;
  /** Tool calls it made: counted, or as it reported. */
  steps: number;
  /** One line: progress while it runs, else its result or error. */
  detail?: string;
  /** Its own steps, its record and its call: what its panel reads. */
  run: SubagentRun;
  children: AgentNode[];
  below: AgentStatus[];
};

/**
 * Reads how the session stands: whether the host drives the reply a run is in, which harness wrote it and whether the machine
 * a delegated run is on can be reached now (none: it is not asked; the record's own `link` says).
 */
export type AgentContext = { live(run: SubagentRun): boolean; harness(run: SubagentRun): Agent | undefined; workspace?: string; reachable?(run: SubagentRun): boolean };

/** Where a node's live count runs from: its start, while it is active with no end; none once it says how long it took. */
export const runningFrom = (node: Pick<AgentNode, "startedAt" | "endedAt" | "status">) => (node.endedAt === undefined && active(node.status) ? node.startedAt : undefined);

/** How long an agent took (or has been going, read at `now`), in ms; none when nothing says. Whether it goes is its status's. */

export const tookMs = (node: Pick<AgentNode, "startedAt" | "endedAt" | "durationMs" | "status">, now: number) => {
  const from = runningFrom(node);
  return from !== undefined ? Math.max(0, now - from) : runMs({ startedAt: node.startedAt, endedAt: node.endedAt, usage: { durationMs: node.durationMs } });
};

const firstLine = (text?: string) => text?.trim().split("\n", 1)[0].replace(/\*\*|__|`/g, "").replace(/^[#>\s-]+/, "") || undefined;

/** What a run says in one line, by its status. */
function detailOf(run: SubagentRun, status: AgentStatus, last?: string, machine?: string) {
  const info = run.info;
  const where = machine ?? "the machine";
  switch (status) {
    case "blocked":
      return info?.blocked === "approval" ? "Needs your approval" : "Asks you a question";
    case "queued":
      return `Waiting for ${where} to take it`;
    case "waiting":
      return firstLine(info?.summary) ?? `Reconnecting to ${where}`;
    case "running":
      return firstLine(info?.summary) ?? last;
    case "unreachable":
      return firstLine(info?.result) ?? firstLine(info?.summary) ?? firstLine(info?.error) ?? `${where} can't be reached`;
    case "failed":
      return firstLine(info?.error) ?? firstLine(info?.result);
    default:
      return firstLine(info?.result) ?? firstLine(info?.summary);
  }
}

function lastStep(run: SubagentRun, workspace?: string) {
  for (let index = run.steps.length - 1; index >= 0; index--) {
    const title = stepTitle(run.steps[index], workspace);
    if (title) return title;
  }
  return run.info?.summary;
}

const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((each, index) => each === b[index]);

/** Whether `next` says what `before` did: the same records, calls and last step, and the same place in the tree. */
function same(before: AgentNode, next: AgentNode) {
  return (
    before.run.info === next.run.info && before.run.call === next.run.call && before.run.steps.length === next.run.steps.length &&
    before.run.steps.at(-1) === next.run.steps.at(-1) && before.status === next.status && before.parentId === next.parentId && before.depth === next.depth &&
    before.harness === next.harness && before.detail === next.detail && before.title === next.title && before.origin === next.origin && before.machine?.name === next.machine?.name &&
    sameList(before.children, next.children) && sameList(before.below, next.below)
  );
}

/**
 * The agents of a session's `runs` as a forest: each run under the run that started it, in the order they first appear, those
 * of no parent (or of one the session does not hold) at the top, or just `roots` when given. Linear in the runs and their
 * steps; nodes that did not change are `before`'s own (the tree is cheap to keep up while a reply streams).
 */
export function agentTree(runs: RunSource, context: AgentContext, before: readonly AgentNode[] = [], roots?: readonly string[]): AgentNode[] {
  /** The run that started `id`, when the session holds it (a run whose parent it does not hold is the main agent's). */
  const parentIdOf = (id: string) => {
    const parent = runs.get(id)?.info?.parentRunId;
    return parent && parent !== id && runs.get(parent) ? parent : undefined;
  };
  const prior = new Map<string, AgentNode>();
  const index = (nodes: readonly AgentNode[]) => nodes.forEach((node) => (prior.set(node.id, node), index(node.children)));
  index(before);
  const seen = new Set<string>();
  /** The agent that started `id`, then the one that started it, ... up to the main agent's: the chain from the top. */
  const chain = (id: string) => {
    const above: string[] = [];
    for (let parent = parentIdOf(id); parent && !above.includes(parent) && parent !== id; parent = parentIdOf(parent)) above.unshift(parent);
    return above;
  };
  /** Whether the host drives what `above` (an agent chain from the top) started: each runs and is driven in turn. */
  const driving = (above: readonly string[]) =>
    above.reduce((driven, id) => {
      const run = runs.get(id);
      if (!run) return false;
      const live = context.live(run) || driven;
      return live && active(agentStatus(run, live, context.reachable?.(run)));
    }, false);
  function build(id: string, depth: number, driven: boolean): AgentNode | undefined {
    const run = runs.get(id);
    if (!run || seen.has(id)) return undefined;
    seen.add(id);
    const live = context.live(run) || driven;
    const status = agentStatus(run, live, context.reachable?.(run));
    const { title, type } = runName(run.info, run.call?.input);
    const info = run.info;
    const remote = isDelegated(run) ? info?.remote : undefined;
    const machine = remote ? { name: remote.machineName, os: remote.os } : undefined;
    const children: AgentNode[] = [];
    const node: AgentNode = {
      id, parentId: parentIdOf(id), depth, origin: info?.origin === "delegated" ? "delegated" : "native", title, type, model: info?.model,
      harness: context.harness(run), machine, status, blocked: info?.blocked, startedAt: info?.startedAt, endedAt: info?.endedAt, durationMs: info?.usage?.durationMs,
      tokens: info?.usage?.totalTokens, costUsd: info?.usage?.costUsd, steps: Math.max(stepCalls(run).length, info?.usage?.toolUses ?? 0),
      detail: detailOf(run, status, lastStep(run, context.workspace), machine?.name), run, children, below: [],
    };
    // A running agent that the host drives drives what it started.
    for (const child of runs.kids(id)) {
      const built = build(child, depth + 1, live && active(status));
      if (built) children.push(built);
    }
    node.below = children.flatMap((child) => [child.status, ...child.below]);
    const was = prior.get(id);
    return was && same(was, node) ? was : node;
  }
  const wanted = roots ?? runs.roots();
  return wanted.flatMap((id) => {
    const above = chain(id);
    return build(id, above.length, driving(above)) ?? [];
  });
}

/** The runs a marker names, each once (a run told twice is one). */
export const uniqueMarks = (marks: Wake["runs"]) => marks.filter((mark, index) => marks.findIndex((each) => each.toolCallId === mark.toolCallId) === index);

/**
 * A run a wake's marker names, as every surface says it: the run's own node when the session holds it (its title, its
 * status, its time; the marker never speaks over it), else the marker's snapshot of it as it ended (`snapshot`, to be said as
 * such: its name, how it ended, how long it took then).
 */
export type WakeRun = { id: string; title: string; status: AgentStatus; snapshot: boolean; node?: AgentNode; mark: Wake["runs"][number] };

export const wakeRun = (mark: Wake["runs"][number], node?: AgentNode): WakeRun =>
  node ? { id: mark.toolCallId, title: node.title, status: node.status, snapshot: false, node, mark } : { id: mark.toolCallId, title: mark.name, status: mark.status, snapshot: true, mark };

/** How long a wake's run took, in ms: its node's own time (read at `now`), else the marker's snapshot of it. */
export const wakeRunMs = (run: WakeRun, now: number) => (run.node ? tookMs(run.node, now) : run.mark.durationMs);

/** Every node of `nodes` and under them, in reading order (a node, then what it started). */
export const flatten = (nodes: readonly AgentNode[]): AgentNode[] => nodes.flatMap((node) => [node, ...flatten(node.children)]);

/** The node `id` among `nodes`, at any depth. */
export function nodeOf(nodes: readonly AgentNode[], id: string): AgentNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const inner = nodeOf(node.children, id);
    if (inner) return inner;
  }
}

/** The agents that started `node`, nearest first (its parent, then its parent's, up to the main agent's). */
export function ancestors(nodes: readonly AgentNode[], node: Pick<AgentNode, "parentId">): AgentNode[] {
  const all = new Map(flatten(nodes).map((each) => [each.id, each]));
  const chain: AgentNode[] = [];
  for (let id = node.parentId; id; id = all.get(id)?.parentId) {
    const found = all.get(id);
    if (!found || chain.includes(found)) break;
    chain.push(found);
  }
  return chain;
}

/** The statuses of `nodes` and of everything under them. */
export const statusesOf = (nodes: readonly AgentNode[]) => flatten(nodes).map((node) => node.status);

/**
 * The group's heading. One agent, with none under it, is named by its title, as it reads on its own; more are counted
 * (those under them too). A reply with one agent still gets the group's row rather than a bare card: the same collapsed
 * line for one or ten, the same place to open it, so a reply that grows a second agent does not swap one shape for another.
 */
export const groupTitle = (titles: readonly string[]) => (titles.length === 1 ? titles[0] : `${titles.length} agents`);

/** The group's spoken name: "3 agents, 2 running, 1 blocked"; "Agent Audit the API, running". */
export const groupSpoken = (titles: readonly string[], statuses: readonly AgentStatus[]) =>
  `${titles.length === 1 ? `Agent ${titles[0]}` : `${titles.length} agents`}, ${tally(statuses)}`;

/** The span the group took: from its first start to its last end, or to `now` while any runs. Ms, none without times. */
export function span(runs: readonly { startedAt?: number; endedAt?: number; active: boolean }[], now: number) {
  const starts = runs.flatMap((run) => (run.startedAt === undefined ? [] : [run.startedAt]));
  if (!starts.length) return undefined;
  const ends = runs.map((run) => (run.active ? now : (run.endedAt ?? run.startedAt ?? now)));
  return Math.max(0, Math.max(...ends) - Math.min(...starts));
}

/** The delegating call: a host tool, drawn as the run's card once the reply has one (a follow-up that started a task has one; a steer has none, so it stays a row). */
export const delegates = (part: AgentPart) => part.type === "dynamic-tool" && (part.toolName === "delegate_task" || part.toolName === "thread_send");

/** A call that failed or was refused stays a row of its own: what went wrong is the call's, not a run's. */
const failedCall = (part: AgentPart) => isToolUIPart(part) && (part.state === "output-error" || part.state === "output-denied");

/** Calls asking for approval stay rows: the user answers them where they are. */
const asking = (part: AgentPart) => isToolUIPart(part) && part.state === "approval-requested";

/**
 * The agents of a reply's parts that stand at one level (`parent`: none for the main agent's, else that run's), in the
 * order they first appear: each subagent call, and each run record. A run's level is its record's `parentRunId`; before
 * its record comes (or if it never does) it is the level of the step its call is, the run that made the call.
 */
export function agentIds(parts: readonly AgentPart[], parent?: string): string[] {
  const records = new Set(parts.flatMap((part) => (part.type === "data-subagent" && part.id ? [part.id] : [])));
  const runs = new Set([...records, ...parts.flatMap((part) => (isToolUIPart(part) && startsSubagent(part) ? [part.toolCallId] : []))]);
  // A parent these parts do not hold leaves the run at the top, as `agentTree` does.
  const level = (id: string, of?: string) => (of && of !== id && runs.has(of) ? of : undefined);
  const levels = new Map<string, string | undefined>();
  for (const part of parts) {
    if (part.type === "data-subagent" && part.id) levels.set(part.id, level(part.id, part.data.parentRunId));
    else if (isToolUIPart(part) && !records.has(part.toolCallId)) levels.set(part.toolCallId, level(part.toolCallId, parentOf(part)));
  }
  const ids = parts.flatMap((part) => {
    if (part.type === "data-subagent") return part.id && levels.get(part.id) === parent ? [part.id] : [];
    return isToolUIPart(part) && startsSubagent(part) && !asking(part) && levels.get(part.toolCallId) === parent ? [part.toolCallId] : [];
  });
  return [...new Set(ids)];
}

/** Whether `part` is drawn by the group of `ids` instead of a row: a subagent call, or a delegating call that went through. */
export const groupedIn = (part: AgentPart, ids: ReadonlySet<string>) =>
  isToolUIPart(part) && ids.has(part.toolCallId) && !asking(part) && (startsSubagent(part) || (delegates(part) && !failedCall(part)));
