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
export type ToolPart = ToolUIPart<AgentTools> | DynamicToolUIPart;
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

const isToolPart = (part: AgentPart): part is ToolPart => part.type === "dynamic-tool" || part.type.startsWith("tool-");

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

/**
 * Every run of a session's replies by id: the one place that says which record is a run's, whichever surface asks. Of the
 * replies that hold one id (a resumed or regenerated turn, a reused agent id) the newest that has the run's record is its
 * run, else the newest that has its call. Built once per list of replies (`runIndex` is kept per list, so every reader of a
 * session's messages shares it) from each reply's own cached runs, so only a reply that changed is read again and a run that
 * did not change is the very object it was.
 */
export class RunIndex {
  /** Every run, in the order they first appear. */
  readonly ids: string[];
  /** The runs of no known parent: the main agent's, and those whose parent these replies do not hold. */
  readonly top: string[] = [];
  private readonly runs = new Map<string, SubagentRun>();
  private readonly children = new Map<string, string[]>();

  constructor(readonly messages: readonly AgentMessage[]) {
    const held = new Map<string, SubagentRun[]>();
    for (const message of messages) {
      for (const run of runsOf(message)) {
        const same = held.get(run.toolCallId);
        if (same) same.push(run);
        else held.set(run.toolCallId, [run]);
      }
    }
    for (const [id, same] of held) {
      const run = same.findLast((each) => each.info) ?? same.at(-1);
      if (run) this.runs.set(id, run);
    }
    this.ids = [...this.runs.keys()];
    for (const [id, run] of this.runs) {
      const parent = run.info?.parentRunId;
      const siblings = parent && parent !== id && this.runs.has(parent) ? (this.children.get(parent) ?? this.children.set(parent, []).get(parent)) : this.top;
      siblings?.push(id);
    }
  }

  /** The run `id`. */
  get(id: string) {
    return this.runs.get(id);
  }

  /** The runs `id`'s agent started, in order. */
  kids(id: string): readonly string[] {
    return this.children.get(id) ?? [];
  }

  /** The run at the top of `id`'s ancestry (itself, when the main agent started it): where its tree starts. */
  root(id: string) {
    const above = new Set([id]);
    for (let at = id; ; ) {
      const parent = this.runs.get(at)?.info?.parentRunId;
      if (!parent || !this.runs.has(parent) || above.has(parent)) return at;
      above.add(parent);
      at = parent;
    }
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
