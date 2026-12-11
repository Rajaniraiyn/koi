// The delegating side: which machines an agent may delegate to (this one always; paired ones the user enabled), starting
// a task on one, following it to its end, and telling the agent. A task is a record in the ledger plus its run record (`data-subagent`, origin `delegated`) in the
// delegating reply; the child's transcript stays on its machine. Followers are restart-safe: `resume` follows every
// task the ledger still has running and tells the agent of outcomes it has not had. An outcome longer than a tool result
// carries is written to a file on the agent's machine (`results.ts`). A follow-up (`send`) to a finished child is a new
// task on the same child session, followed and woken for like any; one to a running child steers or queues into its task.
import { generateId } from "ai";
import { type Access, accessLevels, narrower } from "../../harness/access";
import { runMs, type Subagent } from "../../harness/subagent";
import { deferred } from "../../lib/deferred";
import { messageOf } from "../../lib/errors";
import { sleep } from "../../lib/sleep";
import type { Connection, Host } from "..";
import type { EndedRun } from "../chunks";
import type { Origin } from "../messages";
import { reportLimit } from "../wake";
import { follow, lastReply, type Observed, type Outcome } from "./follower";
import { matchWorkspace } from "./identity";
import type { Ledger, Task } from "./ledger";
import type { Policy } from "./policy";
import type { ResultFiles } from "./results";
import { matchAny, matchOne, type Named, nameOf } from "./resolve";
import { codeOf, DelegationError, type TaskProfile } from "./protocol";
import { type CapabilitiesResult, runningTaskNext } from "./contract";
import { driverKindOf, isDriverKind, runtimeModeOf, runtimeModesOf } from "./t3";
import { queuedOf } from "../sessions";

/** What the delegating host gives the service: its sessions, as far as delegation needs them. */
export type Bridge = {
  /** The delegating session's workspace; none when it is gone. */
  workspaceOf(session: string): string | undefined;
  /** The rung of the delegating session's permission mode now. */
  access(session: string): Access;
  /** The harness and model the delegating session runs, which a child inherits when it names none. */
  callerOf(session: string): { agent: string; model?: string } | undefined;
  workspaceIdentity(workspace: string): Promise<string | undefined>;
  /** Writes the task's run record into the delegating reply. */
  report(session: string, run: string, record: Subagent): Promise<void>;
  /** The task ended: wakes the delegating agent with it, unless it already has the outcome. */
  ended(session: string, run: EndedRun): Promise<void>;
  /** The agent has the outcome: it is not woken for it. */
  acknowledge(session: string, run: string): void;
};

export type DelegationOptions = {
  self: { id: string; name: string };
  /** The paired machines, as hosts; this device's own may be among them (it is skipped: `local` is it). */
  hosts(): Host[];
  /** This machine as a host: its children are ordinary sessions on it, followed like any machine's. */
  local(): Host;
  ledger: Ledger;
  policy: Policy;
  isDelegated(session: string): boolean;
  bridge: Bridge;
  /** Ms between looks at a running child. */
  poll?: number;
  /** Ms an unfinished reply may stay quiet before the child counts as stopped. */
  quiet?: number;
  backoff?(attempt: number): number;
  /** Ms `delegate` waits for the machine to take the task before it answers `queued`. */
  startWait?: number;
  /** Where an outcome longer than `summary` carries is written for the agent to read; none keeps only the clipped one. */
  results?: ResultFiles;
  /** Called when a delegated task finished and its outcome was delivered to the agent (or no wake needed). */
  onTaskFinished?(task: Task): void | Promise<void>;
};

export type TaskState = "queued" | "running" | "blocked" | "unreachable" | "done" | "failed" | "stopped" | "cancelling";

/** A task as the service knows it; `tools.ts` words it the way the agent reads it. */
export type TaskView = {
  taskId: string;
  status: TaskState;
  /** The machine it runs on: its id, name, and whether it is this one. */
  machine: { id: string; name: string; local: boolean };
  harness?: string;
  model?: string;
  /** The child's session on its machine, once that machine took the task. */
  childSession?: string;
  /** The child's isolated checkout, when it has one: how it was made (`cow-clone` shares blocks, `git-worktree` is plain), its branch and folder on its machine. */
  isolation?: { strategy: "cow-clone" | "git-worktree"; branch: string; path: string; note?: string };
  /** Progress while it runs, the child's reply once it is over (a page of it, when long), the error if it failed. */
  summary?: string;
  /** A finished task's outcome longer than one `summary`: whether this page leaves some out, and where the next starts (none on the last). */
  page?: { truncated: boolean; next?: number };
  blocked?: { kind: "question" | "approval"; on?: string; /** The approval's id and the child's reply it waits in. */ request?: { id: string; run: string } };
  /** The child's workspace on its machine: what its `koi://session` link names. */
  workspace?: string;
  /** The agent asked to stop it. */
  cancelRequested?: boolean;
  /** Set on a `wait` call that ran out of time. */
  waitTimedOut?: boolean;
  next?: string;
};

/** A follow-up (`thread_send`) as the service took it: the task it belongs to (a new one, for a finished child) and how the child got it. */
export type SendView = { view: TaskView; delivery: "started" | "queued" | "steered"; runId: string; messageId: string };

export type SendInput = {
  /** The child's session: `childThreadId`, or `remoteChild.threadId`. */
  thread: string;
  /** Its machine's id, name or label; none matches the child on any machine. */
  machine?: string;
  message: string;
  mode?: "auto" | "queue" | "steer";
  clientRequestId?: string;
};

export const runningNext = runningTaskNext;
const blockedNext = "A question or approval blocks the child; the user answers it on the child's session. Completion still wakes this session. Do not poll.";
const unreachableNext = "The child's machine is out of reach; it is followed again when it is back, and the child goes on there. Completion still wakes this session. Do not poll it.";
const failedNext = "Read `summary`. Start a new `delegate_task` to retry, or do the work yourself.";
const summaryLimit = 4000;
const profileWait = 10_000;
/** The longest a `wait` call holds, as T3 Code's: past it the call returns and the child goes on. */
export const waitLimit = 45_000;
/** How many of a harness's models `capabilities` lists before `search`. */
const shortList = 8;

export type DelegateInput = {
  task: string;
  /** A machine's id, name or label; none (or `this`) is this machine. */
  machine?: string;
  workspace?: string;
  /** T3's `providerInstanceId` or `driverKind` (`t3.ts`), or a unique name that resolves to one. */
  harness?: string;
  model?: string;
  title?: string;
  runtimeMode?: Access;
  isolation?: "shared" | "worktree";
  mode?: "async" | "wait";
  timeoutMs?: number;
  clientRequestId?: string;
};

/** What a finished task has to say: the child's last reply, else why it failed (a child that failed before saying anything has an empty reply, not none). */
const outcomeOf = (task: Task) => task.result || task.error;
/** Where the rest of a long outcome is, for the agent: its file, else (it could not be written) the child itself. */
const restOf = (task: Task) => (task.resultFile ? `All ${task.resultFile.chars} characters are in ${task.resultFile.path}` : "The rest is in the child's session (its `link`)");
/**
 * A finished task's `summary` from character `offset` on: its outcome, or `summaryLimit` characters of it, where the rest
 * is and the `textOffset` that reads on (T3's `t3_thread_read` pages cut-off text the same way).
 */
function summaryOf(task: Task, offset = 0): Pick<TaskView, "summary" | "page"> {
  const text = outcomeOf(task) ?? "";
  if (text.length <= summaryLimit) return { summary: text || undefined };
  const end = Math.min(offset + summaryLimit, text.length);
  const truncated = end < text.length;
  const clip = truncated ? `…\n\n[Clipped at ${end} of ${text.length} characters. ${restOf(task)}; or read on with \`textOffset: ${end}\`.]` : "";
  return { summary: `${text.slice(offset, end)}${clip}`, page: { truncated, next: truncated ? end : undefined } };
}
/**
 * The report the wake prompt carries, which keeps only its first `reportLimit` characters: a longer one leads with where
 * the whole is, so the clip never drops it.
 */
function reportOf(task: Task) {
  const text = outcomeOf(task);
  if (!text || text.length <= reportLimit) return text;
  const where = text.length <= summaryLimit ? `\`task_status\` with taskId "${task.id}" returns all ${text.length} characters.`
    : task.resultFile ? `${restOf(task)}; read it with your file tools.`
    : `\`task_status\` with taskId "${task.id}" returns all ${text.length} characters, ${summaryLimit} at a time with \`textOffset\`.`;
  return `[${where}]\n${text}`;
}
const rank = (access: Access) => accessLevels.indexOf(access);
/** What a name for this machine may be. */
const thisMachine = new Set(["this", "this machine", "here", "local", "localhost", "self"]);
const usable = (agent: TaskProfile["agents"][number]) => agent.installed && agent.signedIn !== false;
const idsOf = (candidates: readonly Named[]) => candidates.map(nameOf).join(", ") || "none";

export function createDelegation(options: DelegationOptions) {
  const { self, ledger, policy, bridge, isDelegated, poll = 1500, quiet = 4000, backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** (attempt - 1)), startWait = 8000 } = options;
  const live = new Map<string, Observed>();
  const waiters = new Map<string, { started: ReturnType<typeof deferred<void>>; over: ReturnType<typeof deferred<void>> }>();
  /** Tasks whose end the agent was queued to hear of, and who waits on a change of each. */
  const over = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();
  /** Follow-ups being sent, by session and `clientRequestId`: a retry that arrives meanwhile gets the same answer. */
  const sending = new Map<string, Promise<SendView>>();
  let closed = false;

  /** The delegating agent as the prompts it sends show their sender: this machine's id, the session, the harness and model it runs. */
  const originOf = (session: string): Origin => ({ host: self.id, session, agent: bridge.callerOf(session)?.agent, model: bridge.callerOf(session)?.model });
  const peers = () => options.hosts().filter((host) => host.id !== self.id);
  const everyMachine = () => [options.local(), ...peers()];
  const isLocal = (host: Host) => host.id === self.id;
  const labelOf = (host: Host) => (isLocal(host) ? `${host.name} (this machine)` : host.name);
  const connectionOf = (host: Host): Connection => host.connection?.() ?? "connected";
  /** The widest a child may be on `host`: this machine has no setting (the delegating session's mode is its cap); a paired one is off until the user enables it. */
  const capOf = (host: Host): Access | undefined => (isLocal(host) ? "full" : policy.access(host.id));
  const poke = (task: string) => listeners.get(task)?.forEach((listener) => listener());

  /** Resolves true when `ready` did not become true in `ms`; checked now and on every change of the task. */
  function waitFor(task: string, ready: () => boolean, ms: number) {
    return new Promise<boolean>((resolve) => {
      const set = listeners.get(task) ?? new Set<() => void>();
      listeners.set(task, set);
      const end = (timedOut: boolean) => {
        clearTimeout(timer);
        set.delete(check);
        resolve(timedOut);
      };
      const check = () => ready() && end(false);
      const timer = setTimeout(() => end(true), ms);
      set.add(check);
      check();
    });
  }

  function recordOf(task: Task): Subagent {
    const seen = live.get(task.id) ?? {};
    return {
      origin: "delegated", description: task.title, prompt: task.prompt, agentType: task.agent, model: task.model,
      status: task.status, background: true, startedAt: task.startedAt, endedAt: task.endedAt,
      summary: task.status === "running" ? seen.summary : undefined, result: task.result, error: task.error, usage: task.usage,
      remote: { hostId: task.machine.id, machineName: task.machine.name, os: task.machine.os, sessionId: task.remote?.session },
      blocked: seen.blocked, link: seen.link,
    };
  }
  const report = (task: Task) => bridge.report(task.session, task.run, recordOf(task)).catch((error) => console.error("Could not write a delegated run:", error));
  const endedRun = (task: Task): EndedRun => ({
    toolCallId: task.run, name: task.title, status: task.status === "running" ? "stopped" : task.status, durationMs: runMs(task), report: reportOf(task), machine: task.machine.id === self.id ? "this machine" : task.machine.name,
  });

  function acknowledge(task: Task) {
    if (!task.delivered) ledger.update(task.id, { delivered: true });
    bridge.acknowledge(task.session, task.run);
  }

  function viewOf(task: Task, offset?: number): TaskView {
    const seen = live.get(task.id);
    const base = {
      taskId: task.id, machine: { id: task.machine.id, name: task.machine.name, local: task.machine.id === self.id },
      harness: task.agent, model: task.model, childSession: task.remote?.session, workspace: task.workspace,
      isolation: task.remote?.checkout && { strategy: task.remote.checkout.strategy, branch: task.remote.checkout.branch, path: task.remote.checkout.path, note: task.remote.checkout.note }, cancelRequested: task.cancel ? true : undefined,
    };
    if (task.status !== "running") {
      const page = summaryOf(task, offset);
      const file = task.resultFile && `The result is longer than \`summary\`: read all of it from ${task.resultFile.path} with your file tools, or page it with \`task_status\` and \`textOffset\`.`;
      const more = page.page?.next !== undefined && !file ? `The result is longer than \`summary\`: call \`task_status\` with \`textOffset: ${page.page.next}\` for more.` : file;
      const next = task.status === "failed" ? (more ? `${more} ${failedNext}` : failedNext) : more;
      return { ...base, status: task.status, ...page, next };
    }
    if (task.cancel) return { ...base, status: "cancelling", next: "The child is being stopped. Do not poll; no wake follows a cancel." };
    if (!task.remote) return { ...base, status: "queued", next: runningNext };
    // Out of reach comes first: what the child waited on when the link dropped may be settled by now, so it is not reported as pending.
    if (seen?.link === "offline") return { ...base, status: "unreachable", summary: seen.summary, next: unreachableNext };
    if (seen?.blocked) return { ...base, status: "blocked", blocked: { kind: seen.blocked, on: seen.blockedOn, request: seen.approval }, next: blockedNext };
    return { ...base, status: "running", summary: seen?.summary, next: runningNext };
  }

  /**
   * Writes a long outcome to its file, once, while the session that would read it is there: the follower brought the
   * whole of it to this machine (a paired machine's child too, read from its history), so the file is whole.
   */
  async function spill(task: Task): Promise<Task> {
    const text = outcomeOf(task) ?? "";
    if (!options.results || task.resultFile || text.length <= summaryLimit || !bridge.workspaceOf(task.session)) return task;
    try {
      const path = await options.results.write(task.id, text);
      return ledger.update(task.id, { resultFile: { path, chars: text.length } }) ?? task;
    } catch (error) {
      console.error("Could not write a delegated task's result:", error);
      return task;
    }
  }

  function finish(task: Task, outcome: Outcome) {
    const current = ledger.find(task.id);
    if (!current || current.status !== "running") return;
    live.delete(task.id);
    const next = ledger.update(task.id, { ...outcome, endedAt: Date.now(), cancel: current.cancel && { ...current.cancel, done: true } });
    if (!next) return;
    const tracked = waiters.get(task.id);
    tracked?.started.resolve();
    // Whoever waits for the end hears of it after the agent was queued to be woken, so reading it there still cancels the wake.
    void spill(next)
      .then(async (spilled) => {
        await report(spilled);
        if (!ledger.find(task.id)?.delivered) await bridge.ended(spilled.session, endedRun(spilled));
      })
      .catch((error) => console.error("Could not tell the agent a task ended:", error))
      .finally(async () => {
        over.add(task.id);
        try {
          // Result delivered (or no wake needed) — safe point for automatic checkout cleanup.
          const latest = ledger.find(task.id) ?? next;
          if (latest.delivered || outcome.status === "stopped") await options.onTaskFinished?.(latest);
        } catch (error) {
          console.error("Could not clean up a delegated task checkout:", error);
        } finally {
          tracked?.over.resolve();
          poke(task.id);
        }
      });
  }

  function track(task: Task) {
    const tracked = { started: deferred<void>(), over: deferred<void>() };
    waiters.set(task.id, tracked);
    const latest = () => ledger.find(task.id) ?? task;
    void follow({
      task: latest,
      host: () => everyMachine().find((host) => host.id === task.machine.id),
      alive: () => !closed && ledger.find(task.id)?.status === "running",
      poll, quiet, backoff,
      started(remote) {
        const next = ledger.update(task.id, { remote });
        tracked.started.resolve();
        if (next) void report(next);
      },
      cancelled() {
        const current = latest();
        ledger.update(task.id, { cancel: { ...current.cancel, done: true } });
      },
      observe(observed) {
        const before = JSON.stringify(live.get(task.id));
        live.set(task.id, { ...live.get(task.id), ...observed, link: observed.link });
        if (before !== JSON.stringify(live.get(task.id))) {
          void report(latest());
          poke(task.id);
        }
      },
      finish: (outcome) => finish(latest(), outcome),
    }).catch((error) => finish(latest(), { status: "failed", error: messageOf(error) }));
    return tracked;
  }

  function machineNamed(name?: string): Host {
    const here = options.local();
    const wanted = name?.trim();
    if (!wanted || thisMachine.has(wanted.toLowerCase()) || wanted === here.id) return here;
    const lower = wanted.toLowerCase();
    const all = everyMachine();
    const named = all.filter((host) => host.id === wanted || host.name.toLowerCase() === lower || labelOf(host).toLowerCase() === lower);
    const found = named.length === 1 ? named : all.filter((host) => host.name.toLowerCase().includes(lower));
    if (found.length === 1) return found[0];
    throw new DelegationError("machine_not_found", found.length ? `"${wanted}" matches several machines (${found.map(labelOf).join(", ")})` : `No machine "${wanted}". Machines: ${all.map(labelOf).join(", ")}`,
      `pass one of the \`environmentId\`s from \`orchestrator_capabilities\`, or omit \`target.environmentId\` to run on this machine (${here.name})`);
  }

  /** Why a child cannot start on `host` now, as the error the agent reads. */
  function unavailable(host: Host): DelegationError | undefined {
    const here = options.local();
    const cap = capOf(host);
    if (!cap) {
      return new DelegationError("delegation_disabled", `Delegation to ${host.name} is off`,
        `the user turns on "Let agents delegate to this machine" for ${host.name} in Settings > Devices; until then omit \`target.environmentId\` to run the child on this machine (${here.name}), or do the work yourself`);
    }
    const connection = connectionOf(host);
    if (connection !== "connected") {
      return new DelegationError("machine_unreachable", `${host.name} is ${connection}`, `omit \`target.environmentId\` to run on this machine (${here.name}), or ask the user to bring ${host.name} online`);
    }
  }

  async function profileOf(host: Host): Promise<TaskProfile> {
    try {
      return await Promise.race([host.taskProfile(), sleep(profileWait).then((): never => { throw new Error("The machine did not answer"); })]);
    } catch (error) {
      throw new DelegationError("machine_unreachable", `${host.name} did not answer: ${messageOf(error)}`, `try again shortly, or omit \`target.environmentId\` to run on this machine (${options.local().name})`);
    }
  }

  function workspaceFor(profile: TaskProfile, explicit: string | undefined, current: string | undefined, identity: string | undefined, host: Host) {
    const listed = profile.workspaces.map((workspace) => workspace.path).join(", ") || "(none: the user adds a workspace there first)";
    if (explicit) {
      const lower = explicit.toLowerCase();
      const exact = profile.workspaces.filter((workspace) => workspace.path === explicit || workspace.name.toLowerCase() === lower);
      const found = exact.length ? exact : profile.workspaces.filter((workspace) => workspace.name.toLowerCase().includes(lower) || workspace.path.toLowerCase().includes(lower));
      if (found.length === 1) return found[0].path;
      throw new DelegationError(found.length ? "workspace_ambiguous" : "workspace_not_found", `${found.length ? "Several workspaces match" : "No workspace matches"} "${explicit}" on ${host.name}`,
        `pass \`target.projectId\` as one of: ${(found.length ? found.map((workspace) => workspace.path).join(", ") : listed)}`);
    }
    // This machine's child works in the delegating session's own workspace.
    if (isLocal(host) && current && profile.workspaces.some((workspace) => workspace.path === current)) return current;
    const match = matchWorkspace(identity, profile.workspaces);
    if ("path" in match) return match.path;
    throw new DelegationError(match.error === "several" ? "workspace_ambiguous" : "workspace_not_found",
      `${match.error === "several" ? "Several workspaces on" : "No workspace on"} ${host.name} ${isLocal(host) ? "fits this session" : "matches this repository"}`,
      `pass \`target.projectId\` as one of: ${match.candidates.join(", ") || listed}`);
  }

  /** The harness and model a child runs: named ones resolved against the machine's catalog, else the delegating session's own, else the machine's defaults. */
  function chosen(profile: TaskProfile, host: Host, input: DelegateInput, caller: { agent: string; model?: string } | undefined, access: Access) {
    const where = isLocal(host) ? "this machine" : host.name;
    const ready = profile.agents.filter((agent) => usable(agent) && (!agent.access || agent.access.some((level) => rank(level) <= rank(access))));
    if (!ready.length) {
      throw new DelegationError("unknown_agent", `${where} has no usable harness${profile.agents.length ? ` (${profile.agents.map((agent) => `${driverKindOf(agent.agent)}: ${!agent.installed ? "not installed" : agent.signedIn === false ? "not signed in" : `no permission mode within "${access}"`}`).join("; ")})` : ""}`,
        isLocal(host) ? "tell the user to install a harness and sign in (Settings), or do the work yourself" : `omit \`target.environmentId\` to run on this machine, or ask the user to set up a harness on ${host.name}`);
    }
    // Harnesses are named the way T3 names them (`t3.ts`), here and in every error.
    const harnesses = ready.map((agent) => ({ id: driverKindOf(agent.agent), label: agent.label }));
    const modelsOf = (agent: TaskProfile["agents"][number]) => agent.models;
    const unknownModel = (agent: TaskProfile["agents"][number], name: string, matches: Named[] = []) => new DelegationError("unknown_model",
      `${matches.length ? `"${name}" matches several ${agent.label} models` : `${agent.label} on ${where} has no model "${name}"`}`,
      `pass \`target.model\` as one of: ${idsOf(matches.length ? matches : modelsOf(agent).slice(0, 20))}`);
    const resolveModel = (agent: TaskProfile["agents"][number], name: string) => {
      // A catalog that has not answered cannot refute a name.
      if (!modelsOf(agent).length) return name;
      const match = matchOne(modelsOf(agent), name);
      if (match.found) return match.found.id;
      throw unknownModel(agent, name, match.matches);
    };

    let agent: TaskProfile["agents"][number] | undefined;
    if (input.harness) {
      const match = matchOne(harnesses, input.harness);
      if (!match.found) {
        throw new DelegationError("unknown_agent", `${match.matches.length ? `"${input.harness}" matches several harnesses` : `${where} has no usable harness "${input.harness}"`}`,
          `pass \`target.providerInstanceId\` as one of: ${idsOf(match.matches.length ? match.matches : harnesses)}`);
      }
      agent = ready.find((candidate) => driverKindOf(candidate.agent) === match.found.id);
    } else if (input.model) {
      const wanted = input.model;
      const hits = ready.filter((candidate) => matchOne(modelsOf(candidate), wanted).found !== undefined);
      agent = hits.length === 1 ? hits[0] : hits.find((candidate) => candidate.agent === caller?.agent);
      if (!agent && hits.length > 1) {
        throw new DelegationError("unknown_model", `"${input.model}" fits models of several harnesses (${hits.map((hit) => driverKindOf(hit.agent)).join(", ")})`, "also pass `target.providerInstanceId` to choose the harness");
      }
      if (!agent) {
        throw new DelegationError("unknown_model", `No harness on ${where} has a model "${input.model}"`,
          `pass \`target.model\` as one of: ${ready.map((candidate) => `${driverKindOf(candidate.agent)}: ${idsOf(modelsOf(candidate).slice(0, 8))}`).join("; ")}`);
      }
    } else {
      agent = ready.find((candidate) => candidate.agent === caller?.agent);
    }
    if (!agent) {
      // Nothing named a harness, so the child would run the delegating session's own. When that one cannot run here, say so:
      // quietly running something else would spend another model's tokens on a task nobody chose it for.
      if (!caller) return { harness: undefined, model: undefined };
      const own = profile.agents.find((candidate) => candidate.agent === caller.agent);
      const why = !own ? "is not offered" : !own.installed ? "is not installed" : own.signedIn === false ? "is not signed in" : `has no permission mode within "${access}"`;
      throw new DelegationError("unknown_agent", `The delegating session's harness (${driverKindOf(caller.agent)}) ${why} on ${where}`,
        `pass \`target.providerInstanceId\` as one of: ${idsOf(harnesses)}`);
    }
    if (input.model) return { harness: agent.agent, model: resolveModel(agent, input.model) };
    // The child inherits the delegating session's model when it runs the same harness and the machine offers it.
    const inherited = !input.harness && agent.agent === caller?.agent && caller.model && modelsOf(agent).some((model) => model.id === caller.model) ? caller.model : undefined;
    return { harness: agent.agent, model: inherited };
  }

  return {
    /** Every machine this session may delegate to, and what `environmentId` (this machine by default) can run: harnesses, models, workspaces; T3's result (`contract.ts`). */
    async capabilities(session: string, input: { environmentId?: string; search?: string } = {}): Promise<CapabilitiesResult> {
      const host = machineNamed(input.environmentId);
      const caller = bridge.callerOf(session);
      const sessionAccess = bridge.access(session);
      const current = bridge.workspaceOf(session);
      const environments = everyMachine().map((machine): CapabilitiesResult["environments"][number] => {
        const cap = isLocal(machine) ? undefined : policy.access(machine.id);
        return {
          environmentId: machine.id, label: labelOf(machine), ...(isLocal(machine) ? { this: true as const } : {}),
          status: connectionOf(machine) === "connected" ? "reachable" : "unreachable",
          delegation: isLocal(machine) ? "always" : cap ? "enabled" : "disabled", ...(cap ? { access: runtimeModeOf(cap) } : {}),
        };
      });
      const base = {
        parentThreadId: session, inheritedProviderInstanceId: caller ? driverKindOf(caller.agent) : null, inheritedModel: caller?.model ?? null,
        runtimeMode: runtimeModeOf(sessionAccess), interactionMode: "default" as const,
        features: { appOwnedSubagents: false, asyncPolling: true, cancellation: true, batchThreadCreation: false, threadManagement: false, incrementalThreadRead: false, scheduledTasks: false, maxBatchThreads: 0 },
        environmentId: host.id,
      };
      const refusal = unavailable(host);
      if (refusal) return { ...base, environments, providers: [], unavailable: [], workspaces: [], next: refusal.message };
      const profile = await profileOf(host);
      const limit = narrower(capOf(host) ?? "read-only", sessionAccess);
      const search = input.search?.trim();
      const providers: CapabilitiesResult["providers"] = [];
      const skipped: string[] = [];
      for (const agent of profile.agents) {
        const kind = driverKindOf(agent.agent);
        if (!isDriverKind(kind)) {
          skipped.push(`${kind}: this Koi cannot run it`);
          continue;
        }
        const why = !agent.installed ? "not installed" : agent.signedIn === false ? "not signed in" : agent.access && !agent.access.some((level) => rank(level) <= rank(limit)) ? `no permission mode within "${limit}"` : undefined;
        if (why) {
          skipped.push(`${kind}: ${why}`);
          continue;
        }
        const catalog = agent.models.map(({ id, label, isDefault }) => ({ id, ...(label && label !== id ? { label } : {}), isDefault }));
        const listed = search ? matchAny(agent.models, search).map((match) => catalog.find((model) => model.id === match.id)).flatMap((model) => (model ? [model] : []))
          : [...catalog.filter((model) => model.isDefault), ...catalog.filter((model) => !model.isDefault)];
        const shown = listed.slice(0, search ? 20 : shortList);
        if (search && !shown.length) continue;
        providers.push({
          providerInstanceId: kind, driverKind: kind, displayName: agent.label, models: shown.map(({ id, label }) => ({ id, ...(label ? { label } : {}) })),
          ...(catalog.length > shown.length ? { omittedModels: catalog.length - shown.length } : {}),
          runtimeModes: runtimeModesOf((agent.access ?? accessLevels).filter((level) => rank(level) <= rank(limit))),
          canRunChildTask: true, canRunCrossProviderChildTask: true,
          constraints: [
            ...(agent.model ? [`Default model: ${agent.model}.`] : []),
            ...(agent.constraints ?? []),
            ...(agent.agent === caller?.agent ? ["Same harness as this session: a native subagent may fit better."] : []),
          ],
        });
      }
      const workspaces = profile.workspaces.map(({ path, name }) => ({ path, name, ...(isLocal(host) && path === current ? { current: true as const } : {}) }));
      const there = isLocal(host) ? "this machine" : host.name;
      const next = providers.length
        ? `Call \`delegate_task\`${isLocal(host) ? "" : ` with \`target.environmentId: "${host.id}"\``}; \`target.providerInstanceId\` and \`target.model\` take ids from \`providers\` (a unique name such as "haiku" also resolves). Omit both to inherit yours.`
        : search ? `No model on ${there} matches "${search}". Call \`orchestrator_capabilities\` again without \`search\`.`
        : `No harness on ${there} can run a child (${skipped.join("; ") || "none installed"}). Tell the user, or do the work yourself.`;
      return {
        ...base, environments: environments.map((view) => (view.environmentId === host.id ? { ...view, os: profile.os } : view)),
        providers, unavailable: skipped, workspaces, next,
      };
    },

    async delegate(session: string, run: string, input: DelegateInput): Promise<TaskView> {
      // The depth limit is checked here, not left to the prompt: a delegated child never delegates.
      if (isDelegated(session)) throw new DelegationError("delegation_depth_exceeded", "This session runs a delegated task; it cannot delegate again", "do the work yourself and put the result in your final reply");
      const requestId = input.clientRequestId ?? run;
      const known = ledger.byRequest(session, requestId);
      if (known) return viewOf(known);
      const host = machineNamed(input.machine);
      const refusal = unavailable(host);
      if (refusal) throw refusal;
      const limit = narrower(capOf(host) ?? "read-only", bridge.access(session));
      const access = input.runtimeMode ?? limit;
      if (rank(access) > rank(limit)) {
        throw new DelegationError("runtime_mode_escalation_denied", `A task ${isLocal(host) ? "here" : `on ${host.name}`} may do at most "${limit}" (the narrower of this session's mode${isLocal(host) ? "" : " and the machine's cap"}); "${access}" is wider`,
          `omit \`runtimeMode\` to inherit "${limit}", or ask for "${limit}" or narrower`);
      }
      const [profile, workspace] = await Promise.all([profileOf(host), bridge.workspaceOf(session)]);
      // TODO(t3-parity): T3 refuses a worktree for a remote child; Koi asks the child's machine to make the checkout from its own
      // clone (`../worktree`), and refuses a machine whose Koi predates it. Reconsider if the parent's exact commit must carry over.
      if (input.isolation === "worktree" && !profile.isolation?.includes("worktree")) {
        throw new DelegationError("unsupported_option", `${isLocal(host) ? "This machine" : host.name} cannot prepare an isolated checkout (its Koi predates them)`, `call again with \`isolation: "shared"\`, or update Koi on ${host.name}`);
      }
      const identity = workspace && !isLocal(host) ? await bridge.workspaceIdentity(workspace) : undefined;
      const path = workspaceFor(profile, input.workspace, workspace, identity, host);
      const { harness, model } = chosen(profile, host, input, bridge.callerOf(session), access);
      const task: Task = {
        id: `task-${generateId()}`, session, run, clientRequestId: requestId, machine: { id: host.id, name: host.name, os: profile.os }, workspace: path,
        title: input.title?.trim() || input.task.split("\n", 1)[0].slice(0, 80), prompt: input.task, agent: harness, model, access, isolation: input.isolation,
        from: { machine: self.name, ...originOf(session) }, status: "running", startedAt: Date.now(), delivered: false,
      };
      ledger.add(task);
      const tracked = track(task);
      await report(task);
      await Promise.race([tracked.started.promise, sleep(startWait)]);
      const now = ledger.find(task.id) ?? task;
      if (now.status === "failed" && !now.remote) {
        acknowledge(now);
        // The machine's own refusal to isolate already says what to do.
        if (codeOf(now.error) === "isolation_unavailable") throw new Error(now.error);
        throw new DelegationError("machine_unreachable", now.error ?? `${host.name} refused the task`, isLocal(host) ? "read the error, fix the request, and call `delegate_task` again, or do the work yourself" : `fix the request as the error says, or omit \`target.environmentId\` to run on this machine (${options.local().name})`);
      }
      if (input.mode === "wait") {
        // A question or approval ends the wait too: nothing the agent can call answers it.
        const timedOut = await waitFor(task.id, () => over.has(task.id) || live.get(task.id)?.blocked !== undefined, Math.min(input.timeoutMs ?? waitLimit, waitLimit));
        const after = ledger.find(task.id) ?? now;
        if (after.status !== "running") acknowledge(after);
        return { ...viewOf(after), waitTimedOut: timedOut || undefined };
      }
      return viewOf(now);
    },

    /** The task's state, a finished one's outcome from `textOffset` on; reading an outcome is the agent having it, so it is not woken for it. */
    status(session: string, taskId: string, textOffset?: number): TaskView {
      const task = ledger.find(taskId);
      if (!task || task.session !== session) throw missing(session, taskId);
      const length = (outcomeOf(task) ?? "").length;
      if (textOffset && task.status !== "running" && textOffset >= length) {
        throw new DelegationError("invalid_request", `\`textOffset\` ${textOffset} is past the end of the result (${length} characters)`, "omit `textOffset` to read from the start, or pass a `nextTextOffset` that `task_status` returned");
      }
      if (task.status !== "running") acknowledge(task);
      return viewOf(ledger.find(taskId) ?? task, textOffset);
    },

    /** Asks the child's machine to stop its turn; retried while it is out of reach, and the outcome is `stopped`. */
    cancel(session: string, taskId: string, reason?: string): TaskView {
      const task = ledger.find(taskId);
      if (!task || task.session !== session) throw missing(session, taskId);
      if (task.status !== "running") return viewOf(task);
      // The agent asked, so it needs no wake for the outcome.
      const next = ledger.update(taskId, { cancel: { reason, done: false }, delivered: true });
      if (!next) throw missing(session, taskId);
      void report(next);
      return viewOf(next);
    },

    /**
     * A message from the delegating agent to its own child (`thread_send`). A running child is steered (or the message
     * queued for its next turn, `mode: "queue"`, or by a harness that reads nothing mid-turn) and the message joins its task;
     * a finished one starts its next turn with the message, as a new task with this call's run record, followed and woken
     * for as `delegate` does. Only the session that delegated the child reaches it, within its permission mode now. A call
     * whose `clientRequestId` was sent before (a retry, or one still in flight) answers what that one did and sends nothing.
     */
    async send(session: string, run: string, input: SendInput): Promise<SendView> {
      if (isDelegated(session)) throw new DelegationError("delegation_depth_exceeded", "This session runs a delegated task; it has no children to message", "do the work yourself and put the result in your final reply");
      const requestId = input.clientRequestId ?? run;
      const key = `${session}\n${requestId}`;
      const pending = sending.get(key);
      if (pending) return pending;
      const sent = ledger.bySend(session, requestId);
      if (sent) return { view: viewOf(ledger.find(sent.task.id) ?? sent.task), delivery: sent.sent.delivery, runId: sent.task.run, messageId: sent.sent.messageId };
      const known = ledger.byRequest(session, requestId);
      if (known) return { view: viewOf(known), delivery: "started", runId: known.run, messageId: requestId };
      const call = sendOnce(session, run, requestId, input);
      sending.set(key, call);
      try {
        return await call;
      } finally {
        sending.delete(key);
      }
    },

    /** A wake prompt carried these runs' outcomes to the agent. */
    delivered(session: string, runs: readonly string[]) {
      for (const task of ledger.all()) {
        if (task.session === session && runs.includes(task.run) && !task.delivered) {
          const next = ledger.update(task.id, { delivered: true });
          if (next && next.status !== "running") void Promise.resolve(options.onTaskFinished?.(next)).catch((error) => console.error("Could not clean up a delegated task checkout:", error));
        }
      }
    },

    /** The session is gone: its running tasks are cancelled and its finished ones forgotten, with the files of their results. */
    forget(session: string) {
      for (const task of ledger.all()) {
        if (task.session !== session) continue;
        if (task.status === "running") ledger.update(task.id, { cancel: { done: false }, delivered: true });
        else if (task.resultFile) void options.results?.remove(task.resultFile.path);
      }
      ledger.forget((task) => task.session !== session || task.status === "running");
    },

    /** Follows every task the ledger still has running, and wakes agents for outcomes they have not had (after a restart). */
    resume() {
      for (const task of ledger.all()) {
        if (!bridge.workspaceOf(task.session)) continue;
        if (task.status === "running" && !waiters.has(task.id)) {
          void report(task);
          track(task);
        } else if (task.status !== "running" && !task.delivered) {
          // The last launch may have ended before it wrote the result's file.
          void spill(task).then((spilled) => bridge.ended(spilled.session, endedRun(spilled)));
        }
      }
      void options.results?.sweep((taskId) => ledger.find(taskId) !== undefined).catch(() => {});
    },

    close() {
      closed = true;
    },
    /** The task `taskId` as the agent sees it, for tests and the host. */
    view: (taskId: string) => {
      const task = ledger.find(taskId);
      return task ? viewOf(task) : undefined;
    },
  };

  /** `send` once its request is known to be new. */
  async function sendOnce(session: string, run: string, requestId: string, input: SendInput): Promise<SendView> {
    const named = input.machine ? machineNamed(input.machine) : undefined;
    const mine = ledger.all().filter((task) => task.session === session && task.remote?.session === input.thread && (!named || task.machine.id === named.id));
    const last = mine.sort((a, b) => a.startedAt - b.startedAt).at(-1);
    if (!last?.remote) {
      const any = ledger.all().some((task) => task.session === session && task.remote);
      throw new DelegationError("task_not_found", `No child thread ${input.thread} of this session${named ? ` on ${named.name}` : ""}`,
        any ? "pass a `childThreadId` (or `remoteChild.threadId` with its `environmentId`) that `delegate_task` returned in this session" : "call `delegate_task` first; this session has no children");
    }
    const host = everyMachine().find((machine) => machine.id === last.machine.id);
    if (!host) throw new DelegationError("machine_unreachable", `${last.machine.name} is no longer paired`, "start a new `delegate_task` on a machine `orchestrator_capabilities` lists, or do the work yourself");
    const refusal = unavailable(host);
    if (refusal) throw refusal;
    // The child keeps the mode it was given; a session whose own mode narrowed since then cannot set it going again.
    const limit = narrower(capOf(host) ?? "read-only", bridge.access(session));
    if (rank(last.access) > rank(limit)) {
      throw new DelegationError("runtime_mode_escalation_denied", `The child runs at "${last.access}", wider than the "${limit}" this session may delegate now`, "start a new `delegate_task`, which runs within your mode now, or do the work yourself");
    }
    const child = last.remote.session;
    const mode = input.mode ?? "auto";
    const messageId = `message-${generateId()}`;
    const deliver = async (call: () => Promise<void>) => {
      try {
        await call();
      } catch (error) {
        throw new DelegationError("thread_not_sendable", `${host.name} did not take the message: ${messageOf(error)}`, "start a new `delegate_task` with the context the child needs, or do the work yourself");
      }
    };
    if (last.status === "running") {
      if (last.cancel) throw new DelegationError("thread_not_sendable", "The child is being stopped", "start a new `delegate_task` once it ended, or do the work yourself");
      if (mode !== "queue" && live.get(last.id)?.blocked) {
        throw new DelegationError("thread_not_sendable", "A question or approval blocks the child; the user answers it on the child's session", "send with `mode:'queue'` to have it read on the child's next turn, or end your turn: completion wakes this session");
      }
      const queuedNow = () => { const info = host.sessions().find((each) => each.id === child); return info ? queuedOf(info) : 0; };
      const queuedBefore = queuedNow();
      await deliver(() => (mode === "queue" ? host.queue(child, input.message) : host.send(child, input.message, [], originOf(session))));
      // `send` queues what a harness cannot read mid-turn; a mirror's list may not show it yet, so this is the host's word when it has one.
      const queued = mode === "queue" || queuedNow() > queuedBefore;
      const delivery = queued ? "queued" : "steered";
      const joined = ledger.find(last.id) ?? last;
      ledger.update(last.id, { sends: [...(joined.sends ?? []), { clientRequestId: requestId, messageId, delivery }] });
      return { view: viewOf(ledger.find(last.id) ?? last), delivery, runId: last.run, messageId };
    }
    if (mode === "steer") throw new DelegationError("thread_not_sendable", "The child is idle: there is no turn to steer", "send with `mode:'auto'` to start its next turn");
    // A finished isolated child's clean checkout is removed once its parent has the result: its session has no folder to run in.
    // TODO(t3-parity): T3 keeps a child's worktree until the thread is deleted; Koi could make the checkout again on the child's branch, which needs a `startTask`-like call on the child's machine.
    const checkout = last.remote.checkout?.path;
    if (checkout && !(await host.folders(checkout, true).then(() => true, (error) => !/doesn't exist/.test(messageOf(error))))) {
      throw new DelegationError("thread_not_sendable", `The child's isolated checkout ${checkout} on ${host.name} was removed: its task ended with no changes in it`,
        "start a new `delegate_task` with `isolation: \"worktree\"` and the context the child needs, or do the work yourself");
    }
    // The child's reply now is the task before's: the new task's is the one after it, and so is its usage.
    const [before, used] = await Promise.all([
      lastReply(host, child, false).catch(() => undefined),
      host.usage ? host.usage(child).then((report) => report?.total, () => undefined) : undefined,
    ]);
    const startedAt = Date.now();
    // An idle child's queue would start at once, unless a stop or error held it: a plain send starts the turn either way.
    await deliver(() => host.send(child, input.message, [], originOf(session)));
    const task: Task = {
      id: `task-${generateId()}`, session, run, clientRequestId: requestId, machine: last.machine, workspace: last.workspace,
      title: last.title, prompt: input.message, agent: last.agent, model: last.model, access: last.access, isolation: last.isolation, from: last.from,
      remote: { session: child, startedAt, checkout: last.remote.checkout, after: before?.id, usageBefore: used && { totalTokens: used.totalTokens, costUsd: used.costUsd } },
      sends: [{ clientRequestId: requestId, messageId, delivery: "started" }], status: "running", startedAt, delivered: false,
    };
    ledger.add(task);
    track(task);
    await report(task);
    return { view: viewOf(ledger.find(task.id) ?? task), delivery: "started", runId: run, messageId };
  }

  function missing(session: string, taskId: string) {
    const any = ledger.all().some((task) => task.session === session);
    return new DelegationError("task_not_found", `No task ${taskId} in this session`, any ? "use a `taskId` that `delegate_task` returned in this session" : "call `delegate_task` first; there are no tasks in this session");
  }
}
export type Delegation = ReturnType<typeof createDelegation>;
