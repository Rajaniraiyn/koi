// The chat's message type: `UIMessage` typed with every agent's tools, metadata and data parts.
import type { DynamicToolUIPart, InferUIDataParts, InferUITools, ToolUIPart, UIMessage, UIMessageChunk } from "ai";
import { z } from "zod";
import type { claudeCodeTools } from "../harness/claude-tools";
import type { codexTools } from "../harness/codex-tools";
import { type Subagent, subagentSchema } from "../harness/subagent";
import { questionStateSchema } from "../harness/question";
import { effortSchema } from "../harness/settings";

/** Two tool sets as one: a name both declare takes either's types. */
type Union<A, B> = { [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never) };

export type AgentTools = Union<InferUITools<typeof claudeCodeTools>, InferUITools<typeof codexTools>>;

const count = z.number().optional();
export const jsonObject = z.record(z.string(), z.json());

/** The AI SDK's `LanguageModelUsage` shape; what the agent does not report is left out. */
const usageSchema = z.object({
  inputTokens: count,
  inputTokenDetails: z.object({ noCacheTokens: count, cacheReadTokens: count, cacheWriteTokens: count }).optional(),
  outputTokens: count,
  outputTokenDetails: z.object({ textTokens: count, reasoningTokens: count }).optional(),
  totalTokens: count,
  raw: jsonObject.optional(),
});

/** What each harness adds to a turn's `finish` (`harnessMetadata`), keyed by agent. */
const claudeModelUsage = z.object({
  inputTokens: count, outputTokens: count, thinkingTokens: count,
  cacheReadInputTokens: count, cacheCreationInputTokens: count,
  cacheCreationEphemeral5mInputTokens: count, cacheCreationEphemeral1hInputTokens: count,
  costUSD: count, webSearchRequests: count, contextWindow: count, maxOutputTokens: count,
  canonicalModel: z.string().optional(),
}).catchall(z.json());

export const providerMetadataSchema = z.object({
  "claude-code": z.object({
    sessionId: z.string(), costUsd: z.number(), sessionCostUsd: z.number(), durationMs: z.number(), numTurns: z.number(),
    modelId: z.string(),
    sessionModelUsage: z.record(z.string(), claudeModelUsage),
  }).partial().catchall(z.json()).optional(),
  codex: z.object({ threadId: z.string(), turnId: z.string() }).partial().catchall(z.json()).optional(),
}).catchall(jsonObject);

/**
 * Who sent a prompt when it came from another agent rather than the user (a delegated task's first prompt, a follow-up
 * `thread_send`): the sender's machine (its host id) and session, which the transcript shows by their live title, and the
 * harness and model it ran, for its mark. A prompt with none is the user's own.
 */
export const originSchema = z.object({ host: z.string(), session: z.string(), agent: z.string().optional(), model: z.string().optional() });
export type Origin = z.infer<typeof originSchema>;

export const metadataSchema = z.object({
  /** A prompt's: the agent that sent it, when one did. */
  origin: originSchema.optional(),
  /** A prompt's: when the host took it (ms since the epoch, host clock). */
  createdAt: z.number().optional(),
  /** A reply's completion time on the host clock. */
  completedAt: z.number().optional(),
  /** A reply's harness and model for this turn, independent of later session settings. */
  harness: z.string().optional(),
  model: z.string().optional(),
  requestedModel: z.string().optional(),
  reportedModel: z.string().optional(),
  effort: effortSchema.optional(),
  permissionMode: z.string().optional(),
  usage: usageSchema.optional(),
  /** A finished reply's: cost in US dollars, where the agent says (Claude Code). */
  costUsd: z.number().optional(),
  /** A finished reply's: prompt to end in ms, approvals included. */
  durationMs: z.number().optional(),
  providerMetadata: providerMetadataSchema.optional(),
});

/**
 * Why an autonomous (unprompted) reply began, the first part of that reply: `subagent`, the background runs whose
 * completion woke the agent (several that landed before or during the wake are one marker); `agent`, an autonomous turn
 * whose cause is unknown (an adapter's own); `compaction`, the runtime compacting the conversation on request. A run's `name`,
 * `status` and `durationMs` are a snapshot of it as it ended: what a surface shows only when the run itself cannot be read
 * (its reply is not loaded); otherwise the run's own record says, and the snapshot never speaks over it.
 */
const wakeSchema = z.object({
  cause: z.enum(["subagent", "agent", "compaction"]),
  runs: z.array(z.object({ toolCallId: z.string(), name: z.string(), status: z.enum(["done", "failed", "stopped"]), durationMs: z.number().optional() })),
  at: z.number(),
});
export type Wake = z.infer<typeof wakeSchema>;

export const dataSchemas = {
  "file-change": z.object({ event: z.enum(["create", "modify", "delete"]), path: z.string() }),
  subagent: subagentSchema,
  wake: wakeSchema,
  /** The agent's question to the user, keyed by its request id: pending until answered or cancelled (`harness/question.ts`). */
  question: questionStateSchema,
  /** A mid-turn message the agent has not taken in yet; a `steering-message` part with its id follows once it has. */
  steer: z.object({
    text: z.string(),
    /** Its files while it waits, as a prompt's file parts; once taken in, the `steering-message` holds them instead. */
    files: z.array(z.object({ type: z.literal("file"), mediaType: z.string(), url: z.string(), filename: z.string().optional() })).optional(),
    /** The user sent it as a prompt of its own instead (interrupt and send): it is no longer waiting. */
    sent: z.boolean().optional(),
  }),
};

export type AgentMetadata = z.infer<typeof metadataSchema>;
type AgentData = InferUIDataParts<typeof dataSchemas>;
export type AgentMessage = UIMessage<AgentMetadata, AgentData, AgentTools>;
export type AgentChunk = UIMessageChunk<AgentMetadata, AgentData>;
export type AgentPart = AgentMessage["parts"][number];
/**
 * A call whose `output` the store keeps whole beside the message (`koi-store`, over 32 KiB as JSON): the part holds a
 * preview of the same shape with its long strings cut, and this says where the rest is. `bytes`: the output's size;
 * `message` and `part`: the call's place, which `Host.body` reads the whole output by.
 */
export type ToolBody = { bytes: number; message: string; part: number };
export type ToolPart = (ToolUIPart<AgentTools> | DynamicToolUIPart) & { body?: ToolBody };
export type { Subagent };
/** A run the host no longer drives while its record says it runs is `stopped`, or `lost` (a background run whose channel is gone). */
export type SubagentStatus = Subagent["status"] | "lost";

/** Why `message` is an autonomous reply (its first part), if it is one. */
export function wakeOf(message: AgentMessage): Wake | undefined {
  const first = message.parts[0];
  return first?.type === "data-wake" ? first.data : undefined;
}

/** The tool call of the subagent `part` is a step of; none for the main agent's own. */
export function parentOf(part: AgentPart): string | undefined {
  const metadata = "callProviderMetadata" in part ? part.callProviderMetadata : "providerMetadata" in part ? part.providerMetadata : undefined;
  const id = metadata?.koi?.parentToolCallId;
  return typeof id === "string" ? id : undefined;
}

/** A call that starts a subagent: Claude's Agent (once Task), Codex's spawned agent. */
export const startsSubagent = (part: AgentPart) => part.type === "tool-Agent" || part.type === "tool-spawnAgent" || (part.type === "dynamic-tool" && part.toolName === "Task");

/** A run as one reply holds it: its call, its record, and its own steps (the parts that name it as theirs, and no other run's). */
export type SubagentRun = { toolCallId: string; call?: ToolPart; info?: Subagent; steps: AgentPart[]; message: AgentMessage };

export const isToolPart = (part: AgentPart): part is ToolPart => part.type === "dynamic-tool" || part.type.startsWith("tool-");

/** The runs of `message`, in the order they first appear (an Agent call, or a record), each with its steps. One pass. */
const runsOfMessage = new WeakMap<AgentMessage, SubagentRun[]>();
function runsOf(message: AgentMessage): SubagentRun[] {
  const known = runsOfMessage.get(message);
  if (known) return known;
  const runs = new Map<string, SubagentRun>();
  const own = (id: string) => {
    let run = runs.get(id);
    if (!run) runs.set(id, (run = { toolCallId: id, steps: [], message }));
    return run;
  };
  const steps = new Map<string, AgentPart[]>();
  const calls = new Map<string, ToolPart>();
  for (const part of message.parts) {
    if (part.type === "data-subagent" && part.id) own(part.id).info = part.data;
    else if (isToolPart(part)) {
      calls.set(part.toolCallId, part);
      if (startsSubagent(part)) own(part.toolCallId);
    }
    const parent = parentOf(part);
    const held = parent ? steps.get(parent) : undefined;
    if (held) held.push(part);
    else if (parent) steps.set(parent, [part]);
  }
  // A run's call is the call of its id, whatever the tool (a delegating call is a run's too); a call of no run's id is no run.
  const found = [...runs.values()].map((run) => ({ ...run, call: calls.get(run.toolCallId), steps: steps.get(run.toolCallId) ?? [] }));
  runsOfMessage.set(message, found);
  return found;
}

/** What a source of runs answers: the one place that says which record is a run's, and where it stands in the tree. */
export interface RunSource {
  /** The run `id`. */
  get(id: string): SubagentRun | undefined;
  /** The runs `id`'s agent started, in order. */
  kids(id: string): readonly string[];
  /** The runs of no known parent: the main agent's, and those whose parent the replies do not hold. */
  roots(): readonly string[];
  /** The run at the top of `id`'s ancestry (itself, when the main agent started it): where its tree starts. */
  root(id: string): string;
  /** The delegated run whose session on its machine is `session`. */
  delegated(session: string): string | undefined;
  /** Whether the replies the source reads hold `message` itself. */
  holds(message: AgentMessage): boolean;
}

/** A run's entry among the replies that hold its id: the run as that reply has it, and the reply's place. */
type Held = { run: SubagentRun; at: number };

/** Whether two readings of one run say the same: the same record, call and steps. */
const sameRun = (a: SubagentRun, b: SubagentRun) => a.info === b.info && a.call === b.call && a.steps.length === b.steps.length && a.steps.every((step, index) => step === b.steps[index]);

/** The place of `rank` among `ids` (sorted by their rank in `ranks`): where it is, or where it goes. */
function placeOf(ids: readonly string[], ranks: ReadonlyMap<string, number>, rank: number) {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((ranks.get(ids[middle]) ?? 0) < rank) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Every run of a session's replies by id: the one place that says which record is a run's, whichever surface asks. Of the
 * replies that hold one id (a resumed or regenerated turn, a reused agent id) the newest that has the run's record is its
 * run, else the newest that has its call. Built once per list of replies (`runIndex` is kept per list, so every reader of a
 * session's messages shares it) from each reply's own cached runs, so only a reply that changed is read again and a run that
 * did not change is the very object it was.
 *
 * A live session's index goes on from list to list instead (`advance`): a streamed chunk replaces one reply, and only that
 * reply is read again, whatever the session holds. It says which runs it changed (`drain`).
 */
export class RunIndex implements RunSource {
  /** Every run, in the order they first appear. */
  readonly ids: string[] = [];
  /** The runs of no known parent: the main agent's, and those whose parent these replies do not hold. */
  readonly top: string[] = [];
  /** What this index has read: the replies whose runs it took in (a budget test holds it to what changed). */
  readonly work = { messages: 0 };
  private readonly runs = new Map<string, SubagentRun>();
  /** Per id, the replies that hold it, oldest first. */
  private readonly held = new Map<string, Held[]>();
  private readonly children = new Map<string, string[]>();
  /** Where each id is in `ids`' order, by first appearance. */
  private readonly rank = new Map<string, number>();
  /** The list each placed run stands in: its parent's id, none at the top. */
  private readonly placed = new Map<string, string | undefined>();
  /** The parent each run's record names, whether or not the replies hold that run. */
  private readonly declared = new Map<string, string>();
  /** Who names a run as its parent. */
  private readonly named = new Map<string, Set<string>>();
  private readonly remotes = new Map<string, string>();
  private readonly changes = new Set<string>();
  private topChanged = false;
  private sequence = 0;
  /** The reply, in the list, where the newest id first appeared. */
  private lastFirst = -1;
  private members?: Set<AgentMessage>;
  /** The reply each run that none holds now was last held by, until it is held again or let go. */
  private readonly vacated = new Map<string, number>();

  constructor(private list: readonly AgentMessage[]) {
    list.forEach((message, at) => this.take(message, at));
    for (const id of this.held.keys()) this.settle(id);
    this.changes.clear();
    this.topChanged = false;
  }

  get(id: string) {
    return this.runs.get(id);
  }

  kids(id: string): readonly string[] {
    return this.children.get(id) ?? [];
  }

  roots(): readonly string[] {
    return this.top;
  }

  root(id: string) {
    const above = new Set([id]);
    for (let at = id; ; ) {
      const parent = this.runs.get(at)?.info?.parentRunId;
      if (!parent || !this.runs.has(parent) || above.has(parent)) return at;
      above.add(parent);
      at = parent;
    }
  }

  delegated(session: string) {
    return this.remotes.get(session);
  }

  holds(message: AgentMessage) {
    this.members ??= new Set(this.list);
    return this.members.has(message);
  }

  /** The runs that changed since the last call, and whether the top's list did; what moved is read again by the readers of those. */
  drain() {
    const ids = [...this.changes];
    const top = this.topChanged;
    this.changes.clear();
    this.topChanged = false;
    return { ids, top };
  }

  /**
   * Goes on from the list it has read to `next`, which replaced the replies at `changed` (and appended those past the old end).
   * False when it cannot (replies went, or what changed moved the order the runs first appear in): the index is then not to be
   * used, and a new one is built.
   */
  advance(next: readonly AgentMessage[], changed: Iterable<number>) {
    const before = this.list;
    if (next.length < before.length) return false;
    const touched = new Set<string>();
    const appended = new Set<number>();
    for (const at of changed) {
      const was = before[at];
      const now = next[at];
      if (was === now) continue;
      if (was) {
        for (const id of this.untake(was, at)) touched.add(id);
        if (this.firstMoved) return false;
      } else appended.add(at);
      if (now) for (const id of this.take(now, at, touched)) touched.add(id);
      if (this.firstMoved || this.reordered) return false;
    }
    for (let at = before.length; at < next.length; at++) if (!appended.has(at)) return false;
    this.list = next;
    if (this.members) {
      for (const at of changed) {
        const was = before[at];
        if (was) this.members.delete(was);
        const now = next[at];
        if (now) this.members.add(now);
      }
    }
    for (const id of touched) this.settle(id);
    return true;
  }

  private firstMoved = false;
  private reordered = false;

  /** Takes in the runs of `message`, the reply at `at`; the ids it holds. */
  private take(message: AgentMessage, at: number, touched?: Set<string>): string[] {
    this.work.messages++;
    this.firstMoved = false;
    this.reordered = false;
    const ids: string[] = [];
    let newest = -1;
    for (const run of runsOf(message)) {
      const id = run.toolCallId;
      const list = this.held.get(id);
      if (list && !list.length) {
        // A run that its reply held and this one holds again (the reply was replaced) keeps its place.
        if (this.vacated.get(id) !== at) this.firstMoved = true;
        this.vacated.delete(id);
        list.push({ run, at });
      } else if (!list) {
        if (at < this.lastFirst) this.reordered = true;
        this.lastFirst = Math.max(this.lastFirst, at);
        this.held.set(id, [{ run, at }]);
        newest = this.sequence;
        this.rank.set(id, this.sequence++);
        this.ids.push(id);
      } else {
        const first = list[0].at;
        let place = list.length;
        while (place > 0 && list[place - 1].at > at) place--;
        list.splice(place, 0, { run, at });
        if (list[0].at !== first) this.firstMoved = true;
        // An id this reply introduced, listed after a newer one of its own: the order is rebuilt.
        if (list[0].at === at && (this.rank.get(id) ?? 0) < newest) this.reordered = true;
      }
      ids.push(id);
      touched?.add(id);
    }
    return ids;
  }

  /** Lets go of the runs `message`, the reply at `at`, held; the ids it held. */
  private untake(message: AgentMessage, at: number): string[] {
    this.firstMoved = false;
    const ids: string[] = [];
    for (const run of runsOf(message)) {
      const id = run.toolCallId;
      const list = this.held.get(id);
      if (!list) continue;
      const place = list.findIndex((entry) => entry.at === at && entry.run.message === message);
      if (place < 0) continue;
      list.splice(place, 1);
      if (!list.length) this.vacated.set(id, at);
      else if (place === 0) this.firstMoved = true;
      ids.push(id);
    }
    return ids;
  }

  /** Works out `id`'s run from the replies that hold it, and where it stands. */
  private settle(id: string) {
    const list = this.held.get(id);
    const before = this.runs.get(id);
    if (!list?.length) {
      this.held.delete(id);
      this.vacated.delete(id);
      if (!before) return;
      const remote = before.info?.origin === "delegated" ? before.info.remote?.sessionId : undefined;
      if (remote && this.remotes.get(remote) === id) this.remotes.delete(remote);
      this.runs.delete(id);
      this.declare(id, undefined);
      this.place(id, undefined, false);
      this.rank.delete(id);
      this.ids.splice(this.ids.indexOf(id), 1);
      this.changes.add(id);
      this.relink(id);
      return;
    }
    const run = list.findLast((entry) => entry.run.info)?.run ?? list[list.length - 1].run;
    this.runs.set(id, run);
    if (!before || !sameRun(before, run)) this.changes.add(id);
    const remote = run.info?.origin === "delegated" ? run.info.remote?.sessionId : undefined;
    const was = before?.info?.origin === "delegated" ? before.info.remote?.sessionId : undefined;
    if (was && was !== remote && this.remotes.get(was) === id) this.remotes.delete(was);
    if (remote) {
      const other = this.remotes.get(remote);
      if (!other || (this.rank.get(id) ?? 0) < (this.rank.get(other) ?? 0)) this.remotes.set(remote, id);
    }
    this.declare(id, run.info?.parentRunId);
    this.link(id);
    if (!before) this.relink(id);
  }

  private declare(id: string, parent: string | undefined) {
    const was = this.declared.get(id);
    if (was === parent) return;
    if (was) this.named.get(was)?.delete(id);
    if (parent) {
      this.declared.set(id, parent);
      (this.named.get(parent) ?? this.named.set(parent, new Set()).get(parent))?.add(id);
    } else this.declared.delete(id);
  }

  /** Puts `id` under the run its record names, when the replies hold that one, else at the top. */
  private link(id: string) {
    const parent = this.declared.get(id);
    this.place(id, parent && parent !== id && this.runs.has(parent) ? parent : undefined, true);
  }

  /** The runs that name `id` as their parent stand under it only while the replies hold it. */
  private relink(id: string) {
    for (const child of this.named.get(id) ?? []) if (this.runs.has(child)) this.link(child);
  }

  private place(id: string, parent: string | undefined, present: boolean) {
    const known = this.placed.has(id);
    if (known && this.placed.get(id) === parent && present) return;
    const rank = this.rank.get(id) ?? 0;
    if (known) {
      const was = this.placed.get(id);
      const list = was === undefined ? this.top : this.children.get(was);
      if (list) list.splice(placeOf(list, this.rank, rank), 1);
      this.reached(was);
      this.placed.delete(id);
    }
    if (!present) return;
    const list = parent === undefined ? this.top : (this.children.get(parent) ?? this.children.set(parent, []).get(parent));
    list?.splice(placeOf(list ?? [], this.rank, rank), 0, id);
    this.placed.set(id, parent);
    this.reached(parent);
  }

  private reached(parent: string | undefined) {
    if (parent === undefined) this.topChanged = true;
    else this.changes.add(parent);
  }
}

const indexes = new WeakMap<readonly AgentMessage[], RunIndex>();

/** The runs of `messages` (see `RunIndex`); the same list gives the same index. */
export function runIndex(messages: readonly AgentMessage[]): RunIndex {
  const known = indexes.get(messages);
  if (known) return known;
  const made = new RunIndex(messages);
  indexes.set(messages, made);
  return made;
}

/** The run `toolCallId` started, as `messages` hold it (see `RunIndex`), else a call of another kind it answers to (a delegating call before its record). */
export function subagentRun(messages: readonly AgentMessage[], toolCallId: string): SubagentRun | undefined {
  const run = runIndex(messages).get(toolCallId);
  if (run) return run;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const call = message.parts.find((part): part is ToolPart => isToolPart(part) && part.toolCallId === toolCallId);
    if (call) return { toolCallId, call, steps: message.parts.filter((part) => parentOf(part) === toolCallId), message };
  }
}

/** The newest reply that holds the subagent run or the question `target` (by its id). */
export function holderOf(messages: readonly AgentMessage[], target: string): AgentMessage | undefined {
  return subagentRun(messages, target)?.message ?? messages.findLast((message) => message.parts.some((part) => part.type === "data-question" && part.id === target));
}

/** Every run `message` holds, at any depth, in the order they first appear; `parentRunId` says where each stands in the tree. */
export const subagentsIn = (message: AgentMessage): SubagentRun[] => runsOf(message);

export const stepCalls = (run: SubagentRun) => run.steps.filter(isToolPart);

/** What a finished call says of its run; a call still in flight says nothing. */
const callStatus: Partial<Record<DynamicToolUIPart["state"], Subagent["status"]>> = { "output-error": "failed", "output-denied": "failed", "output-available": "done" };

/**
 * A run's record's status, else its call's; one that runs on record but that nothing on the host drives (`live`) is
 * `lost` (background) or `stopped`. A delegated run's record is the host's follower's to settle, so it stands as written.
 */
export function statusOf(run: SubagentRun, live: boolean): SubagentStatus {
  const status: Subagent["status"] = run.info?.status ?? (run.call ? callStatus[run.call.state] : undefined) ?? "running";
  if (status !== "running" || live || run.info?.origin === "delegated") return status;
  return run.info?.background ? "lost" : "stopped";
}
