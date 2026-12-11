import { isTextUIPart, isToolUIPart } from "ai";
import { computed } from "nsh";
import { busy, type Host } from "../host";
import { isAgent } from "../host/agents";
import { type AgentMessage, type AgentPart, type RunIndex, runIndex, type SubagentRun } from "../host/messages";
import { duration, runningSince } from "../ui/time";
import { type AgentContext, type AgentNode, agentTree, flatten, nodeOf, runningFrom, tookMs } from "./agents";
import { machineOf } from "./remotes";
import type { ToolScope } from "./scope";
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
      if (busy(chat.status) && chat.messages.at(-1)?.id === run.message.id) return true;
      // A background run goes on after its turn: the host says whether it still drives it.
      return run.info?.background === true && run.info.status === "running" && scope.host.sessions().some((session) => session.id === scope.session && session.background === true);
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
        ? remote.sessionId && machineOf(scope.host, remote.hostId).host?.sessions().find((session) => session.id === remote.sessionId)?.agent
        : (callHarness(run.call) ?? run.message.metadata?.harness ?? scope.host.sessions().find((session) => session.id === scope.session)?.agent);
      return harness && isAgent(harness) ? harness : undefined;
    },
  };
}

/** The harness a subagent call belongs to, where only one makes it. */
const callHarness = (call?: SubagentRun["call"]) =>
  !call ? undefined : call.type === "tool-spawnAgent" ? "codex" : call.type === "tool-Agent" ? "claude-code" : undefined;

const sameNodes =(a: readonly AgentNode[], b: readonly AgentNode[]) => a.length === b.length && a.every((node, index) => node === b[index]);

/**
 * The runs of the scope's session, as one index for every reader of its messages (`runIndex`): a run is found by its id
 * whichever turn the reader draws, and a reply the scope's turn shows but the session does not hold (paged in by a view) is
 * read as an older one, under the session's own.
 */
export function sessionRuns(scope: NonNullable<ReturnType<typeof ToolScope>>) {
  const messages = scope.host.chat(scope.session).messages;
  const turn = scope.rowMessages?.();
  if (!turn || turn.every((message) => messages.lastIndexOf(message) >= 0)) return runIndex(messages);
  const known = withTurns.get(messages) ?? withTurns.set(messages, new WeakMap()).get(messages);
  const held = known?.get(turn) ?? runIndex([...turn.filter((message) => messages.lastIndexOf(message) < 0), ...messages]);
  known?.set(turn, held);
  return held;
}
const withTurns = new WeakMap<readonly AgentMessage[], WeakMap<readonly AgentMessage[], RunIndex>>();

/**
 * The agents `roots` started and everything under them (`agentTree`), read from the session's runs. Nodes that did not
 * change are the same objects, so a streaming reply redraws only the agents that moved.
 */
export function agentsOf(scope: ReturnType<typeof ToolScope>, roots: () => readonly string[], workspace?: () => string | undefined) {
  return computed<AgentNode[]>((before) => {
    if (!scope) return [];
    return agentTree(sessionRuns(scope), agentContext(scope, workspace?.() ?? scope.host.sessions().find((session) => session.id === scope.session)?.workspace), before ?? [], roots());
  }, { equals: sameNodes });
}

/** The agent `id` in its session's tree, with the agents above it and under it: what its panel reads. */
export function agentOf(scope: () => ReturnType<typeof ToolScope>, id: () => string, workspace?: () => string | undefined) {
  const forest = computed<AgentNode[]>((before) => {
    const at = scope();
    if (!at) return [];
    const runs = sessionRuns(at);
    return agentTree(runs, agentContext(at, workspace?.()), before ?? [], [runs.root(id())]);
  }, { equals: sameNodes });
  return { forest, node: computed(() => nodeOf(forest(), id())) };
}

/** Every agent of a session in reading order, as the launcher lists them: the same nodes the rows and panels read. */
export const sessionAgents = (scope: NonNullable<ReturnType<typeof ToolScope>>, workspace?: string) => flatten(agentTree(sessionRuns(scope), agentContext(scope, workspace)));
