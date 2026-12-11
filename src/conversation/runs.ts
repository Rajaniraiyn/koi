import { isTextUIPart, isToolUIPart } from "ai";
import { computed } from "nsh";
import { busy, type Host } from "../host";
import { isAgent } from "../host/agents";
import { lastOf, runsOf } from "../host/chat-index";
import { type AgentMessage, type AgentPart, RunIndex, type RunSource, type SubagentRun } from "../host/messages";
import { sessionOf } from "../host/session-table";
import { duration, runningSince } from "../ui/time";
import { type AgentContext, type AgentNode, agentTree, flatten, nodeOf, runningFrom, tookMs } from "./agents";
import { machineOf } from "./remotes";
import { type ToolScope, workspaceIn } from "./scope";
import { look } from "./tool-views";

export function stepTitle(part: AgentPart, workspace?: string) {
  if (isTextUIPart(part)) return part.text.trim().split("\n", 1)[0].replace(/\*\*|__|`/g, "").replace(/^[#>\s]+/, "");
  if (part.type === "reasoning") return part.state === "streaming" ? "Thinking" : "Thought";
  if (isToolUIPart(part)) return look(part, workspace).title;
  return "";
}

export const stepsSaid = (n: number) => `${n} step${n === 1 ? "" : "s"}`;

/**
 * How long an agent took, in words; none when nothing says. While it runs, read in a binding, it counts live: the binding
 * wakes when the count's text changes (`runningSince`), or reads the span at `at` when given.
 */
export function tookOf(node: Parameters<typeof tookMs>[0], at?: number) {
  const from = runningFrom(node);
  return said(tookMs(node, at ?? (from === undefined ? 0 : runningSince(from))));
}

/** A time in ms, in words. */
export const said = (ms?: number) => (ms === undefined ? undefined : duration(ms));

/**
 * How the session stands for `agentTree`: the host drives a run while its reply is the one being written, or (a background
 * run) while the host says the session still has background work; the harness's mark is the reply's agent's.
 */
export function agentContext(scope: { host: Host; session: string }, workspace?: string): AgentContext {
  return {
    workspace,
    live(run: SubagentRun) {
      const chat = scope.host.chat(scope.session);
      // Read as the status and the last reply's id (each wakes its readers when it changes), never the list: a chunk moves neither.
      if (busy(chat.status) && lastOf(chat) === run.message.id) return true;
      // A background run goes on after its turn: the host says whether it still drives it.
      return run.info?.background === true && run.info.status === "running" && sessionOf(scope.host, scope.session)?.background === true;
    },
    // A delegated run on a machine that is offline cannot be asked, whatever its record last said.
    reachable(run: SubagentRun) {
      const hostId = run.info?.origin === "delegated" ? run.info.remote?.hostId : undefined;
      return !hostId || machineOf(scope.host, hostId).reach !== "offline";
    },
    // Who runs it, for its mark: a delegated run is a session of its own on its machine, whose harness that machine's
    // host says; a call only one harness makes names it (a spawnAgent is Codex's, an Agent call Claude Code's);
    // else the harness that wrote the reply, else the session's.
    harness(run: SubagentRun) {
      const remote = run.info?.origin === "delegated" ? run.info.remote : undefined;
      const harness = remote
        ? remote.sessionId && (() => { const machine = machineOf(scope.host, remote.hostId).host; return machine && sessionOf(machine, remote.sessionId ?? "")?.agent; })()
        : (callHarness(run.call) ?? run.message.metadata?.harness ?? sessionOf(scope.host, scope.session)?.agent);
      return harness && isAgent(harness) ? harness : undefined;
    },
  };
}

/** The harness a subagent call belongs to, where only one makes it. */
const callHarness = (call?: SubagentRun["call"]) =>
  !call ? undefined : call.type === "tool-spawnAgent" ? "codex" : call.type === "tool-Agent" ? "claude-code" : undefined;

const sameNodes =(a: readonly AgentNode[], b: readonly AgentNode[]) => a.length === b.length && a.every((node, index) => node === b[index]);

/**
 * The runs of the scope's session, as one index for every reader of its messages (the chat's own, kept as its replies
 * change: `ChatIndex.runs`): a run is found by its id whichever turn the reader draws, and a reply the scope's turn shows
 * but the session does not hold (paged in by a view) is read as an older one, under the session's own. A reader of one run
 * wakes when that run changed, not when any reply did.
 */
export function sessionRuns(scope: NonNullable<ReturnType<typeof ToolScope>>): RunSource {
  const base = runsOf(scope.host.chat(scope.session));
  const turn = scope.rowMessages?.();
  const older = turn?.filter((message) => !base.holds(message));
  if (!turn || !older?.length) return base;
  const known = layers.get(turn);
  if (known?.base === base && sameMessages(known.older, older)) return known;
  const made = new Older(base, older);
  layers.set(turn, made);
  return made;
}

const layers = new WeakMap<readonly AgentMessage[], Older>();
const sameMessages = (a: readonly AgentMessage[], b: readonly AgentMessage[]) => a.length === b.length && a.every((message, index) => message === b[index]);

/** Runs of replies the session does not hold (`older`, a few of one turn), under the session's own: the session's record wins, else the older reply's. */
class Older implements RunSource {
  private readonly extra: RunIndex;

  constructor(readonly base: RunSource, readonly older: readonly AgentMessage[]) {
    this.extra = new RunIndex(older);
  }

  get(id: string) {
    const held = this.base.get(id);
    const own = this.extra.get(id);
    return held?.info ? held : own?.info ? own : (held ?? own);
  }

  kids(id: string) {
    return this.merged(this.extra.kids(id), this.base.kids(id));
  }

  roots() {
    return this.merged(this.extra.roots(), this.base.roots());
  }

  root(id: string) {
    return this.base.get(id) ? this.base.root(id) : this.extra.root(id);
  }

  delegated(session: string) {
    return this.base.delegated(session) ?? this.extra.delegated(session);
  }

  holds(message: AgentMessage) {
    return this.base.holds(message) || this.older.includes(message);
  }

  private merged(older: readonly string[], held: readonly string[]) {
    return older.length ? [...older.filter((id) => !held.includes(id)), ...held] : held;
  }
}

/**
 * The agents `roots` started and everything under them (`agentTree`), read from the session's runs. Nodes that did not
 * change are the same objects, so a streaming reply redraws only the agents that moved.
 */
export function agentsOf(scope: ReturnType<typeof ToolScope>, roots: () => readonly string[], workspace?: () => string | undefined, shown?: () => boolean) {
  return computed<AgentNode[]>((before) => {
    if (!scope) return [];
    // Frozen while hidden (`freezeWhileHidden`'s rule, kept in the computed so the nodes stay `before`'s own): a hidden view
    // reads no run, so none wakes it, and shown again it reads the latest once.
    if (shown && !shown() && before) return before;
    return agentTree(sessionRuns(scope), agentContext(scope, workspace?.() ?? workspaceIn(scope)), before ?? [], roots());
  }, { equals: sameNodes });
}

/** The agent `id` in its session's tree, with the agents above it and under it: what its panel reads. */
export function agentOf(scope: () => ReturnType<typeof ToolScope>, id: () => string, workspace?: () => string | undefined, shown?: () => boolean) {
  const forest = computed<AgentNode[]>((before) => {
    const at = scope();
    if (!at) return [];
    // Frozen while hidden, as in `agentsOf`: a panel kept mounted behind another costs no chunk anything.
    if (shown && !shown() && before) return before;
    const runs = sessionRuns(at);
    return agentTree(runs, agentContext(at, workspace?.()), before ?? [], [runs.root(id())]);
  }, { equals: sameNodes });
  return { forest, node: computed(() => nodeOf(forest(), id())) };
}

/** Every agent of a session in reading order, as the launcher lists them: the same nodes the rows and panels read. */
export const sessionAgents = (scope: NonNullable<ReturnType<typeof ToolScope>>, workspace?: string) => flatten(agentTree(sessionRuns(scope), agentContext(scope, workspace)));

/** The agent of the delegated run whose session on its machine is `session` (the link to it), with its tree's rest: none while the session holds no such run. */
export function delegatedAgent(scope: ReturnType<typeof ToolScope>, session: () => string | undefined) {
  const forest = computed<AgentNode[]>((before) => {
    const at = session();
    if (!scope || !at) return [];
    const runs = sessionRuns(scope);
    const id = runs.delegated(at);
    return id ? agentTree(runs, agentContext(scope, workspaceIn(scope)), before ?? [], [runs.root(id)]) : [];
  }, { equals: sameNodes });
  return computed(() => flatten(forest()).find((node) => node.run.info?.remote?.sessionId === session()));
}
