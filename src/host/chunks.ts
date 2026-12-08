// A harness turn's stream parts as the AI SDK's UI message chunks (@ai-sdk/harness keeps its own mapping internal), plus
// Koi's: file changes as `data-file-change`, subagent runs as `data-subagent`, usage as metadata, and out-of-order
// parts repaired. The transport's turn composes them.
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { ProviderMetadata } from "ai";
import { asLanguageModelUsage } from "ai/internal";
import type { SubagentEvent } from "../harness/define";
import type { QuestionState } from "../harness/question";
import { runMs, runName } from "../harness/subagent";
import { parseJson } from "../lib/json";
import { type AgentChunk, type AgentMetadata, jsonObject, providerMetadataSchema, type Subagent } from "./messages";

type Part<T extends HarnessV1StreamPart["type"]> = Extract<HarnessV1StreamPart, { type: T }>;

/**
 * Repairs part order for the AI SDK, which fails the whole turn ("No tool invocation found") on a part about a call or
 * text it has not seen start. Such a call gets its start first (named `tool` where unknown, so an approval can still be
 * answered), such words theirs; the rest of a never-started call or text is dropped.
 */
export function repairOrder() {
  const calls = new Set<string>();
  const texts = new Set<string>();
  const reasoning = new Set<string>();
  const idsOf = (type: string) => type.startsWith("text-") ? texts : reasoning;
  return (part: HarnessV1StreamPart): HarnessV1StreamPart[] => {
    switch (part.type) {
      case "tool-input-start": calls.add(part.id); return [part];
      case "tool-call": calls.add(part.toolCallId); return [part];
      case "tool-input-delta": case "tool-input-end": return calls.has(part.id) ? [part] : [];
      case "tool-result": case "tool-approval-request": {
        if (calls.has(part.toolCallId)) return [part];
        calls.add(part.toolCallId);
        const toolName = part.type === "tool-result" ? part.toolName : "tool";
        return [{ type: "tool-call", toolCallId: part.toolCallId, toolName, input: "{}", providerExecuted: true, dynamic: part.type === "tool-result" ? part.dynamic : undefined }, part];
      }
      case "text-start": case "reasoning-start": idsOf(part.type).add(part.id); return [part];
      case "text-delta": case "reasoning-delta": {
        const ids = idsOf(part.type);
        if (ids.has(part.id)) return [part];
        ids.add(part.id);
        return [{ type: part.type === "text-delta" ? "text-start" : "reasoning-start", id: part.id, harnessMetadata: part.harnessMetadata }, part];
      }
      case "text-end": case "reasoning-end": return idsOf(part.type).delete(part.id) ? [part] : [];
      default: return [part];
    }
  };
}

/** Keeps a turn's call identity and metadata across the runtime's partial events. */
export function harnessChunks(isDynamic: (toolName: string) => boolean) {
  type Call = { providerExecuted?: boolean; dynamic: boolean; providerMetadata?: ProviderMetadata };
  const calls = new Map<string, Call>();
  const textMetadata = new Map<string, ProviderMetadata>();
  const reasoningMetadata = new Map<string, ProviderMetadata>();
  const recordCall = (id: string, part: Part<"tool-input-start"> | Part<"tool-call">) => {
    const prior = calls.get(id);
    const call = {
      providerExecuted: part.providerExecuted ?? prior?.providerExecuted,
      dynamic: prior?.dynamic ?? part.dynamic ?? isDynamic(part.toolName),
      providerMetadata: mergeMetadata(prior?.providerMetadata, part.providerMetadata),
    };
    calls.set(id, call);
    return call;
  };
  const wordsMetadata = (part: Part<"text-start" | "text-delta" | "text-end" | "reasoning-start" | "reasoning-delta" | "reasoning-end">) => {
    if (!part.harnessMetadata) return;
    const entries = part.type.startsWith("text-") ? textMetadata : reasoningMetadata;
    const metadata = mergeMetadata(entries.get(part.id), part.harnessMetadata);
    if (metadata) entries.set(part.id, metadata);
    return metadata;
  };
  return {
    providerExecuted: (toolCallId: string) => calls.get(toolCallId)?.providerExecuted,
    map(part: HarnessV1StreamPart): AgentChunk[] {
      switch (part.type) {
        case "stream-start": return [{ type: "start-step" }];
        case "finish-step": return [{ type: "finish-step" }];
        case "text-start": case "reasoning-start":
          return [{ type: part.type, id: part.id, providerMetadata: wordsMetadata(part) }];
        case "text-delta": case "reasoning-delta":
          return [{ type: part.type, id: part.id, delta: part.delta, providerMetadata: wordsMetadata(part) }];
        case "text-end": case "reasoning-end": {
          const providerMetadata = wordsMetadata(part);
          const entries = part.type === "text-end" ? textMetadata : reasoningMetadata;
          entries.delete(part.id);
          return [{ type: part.type, id: part.id, providerMetadata }];
        }
        case "tool-input-start":
          return [{ type: part.type, toolCallId: part.id, toolName: part.toolName, title: part.title, inputEncoding: part.inputEncoding, ...recordCall(part.id, part) }];
        case "tool-input-delta":
          return [{ type: part.type, toolCallId: part.id, inputTextDelta: part.delta }];
        case "tool-call":
          return [{ type: "tool-input-available", toolCallId: part.toolCallId, toolName: part.toolName, input: inputOf(part.input),
            toolMetadata: part.nativeName ? { nativeName: part.nativeName } : undefined, ...recordCall(part.toolCallId, part) }];
        case "tool-result": {
          const call = calls.get(part.toolCallId);
          const context = {
            toolCallId: part.toolCallId,
            providerExecuted: call?.providerExecuted,
            providerMetadata: part.providerMetadata,
            dynamic: call?.dynamic ?? part.dynamic ?? isDynamic(part.toolName),
          };
          return [part.isError
            ? { type: "tool-output-error", errorText: errorText(part.result), ...context }
            : { type: "tool-output-available", output: part.result, preliminary: part.preliminary, ...context }];
        }
        case "file-change": return [{ type: "data-file-change", data: { event: part.event, path: part.path } }];
        default: return [];
      }
    },
  };
}

/** A call's input parsed, or its text where it is not JSON: a call never fails the turn. */
export function inputOf(input: string): unknown {
  const parsed = parseJson(input || "{}");
  return parsed === undefined ? input : parsed;
}

/** Later events can add to a namespace without dropping earlier metadata such as subagent identity. */
function mergeMetadata(before?: ProviderMetadata, next?: ProviderMetadata): ProviderMetadata | undefined {
  if (!before || !next) return next ?? before;
  return { ...before, ...Object.fromEntries(Object.entries(next).map(([name, values]) => [name, { ...before[name], ...values }])) };
}

/** A failed tool's result as a short message: the text, its `message` or `error`, else "The tool failed"; never the data itself. */
export function errorText(result: unknown) {
  if (typeof result === "string") return result.trim() || "The tool failed";
  if (typeof result === "object" && result !== null) {
    if ("message" in result && typeof result.message === "string" && result.message.trim()) return result.message.trim();
    if ("error" in result && typeof result.error === "string" && result.error.trim()) return result.error.trim();
  }
  return "The tool failed";
}

/** Where chunks go: a turn's reply as it streams, or (for a run that outlived its turn) patched onto the reply that holds it. */
export type Writer = (chunks: AgentChunk[]) => void;

/** A background run that ended while no turn held it, and what it reported: what wakes the agent (`Wake`). */
/** `machine`: the machine a delegated run ran on; absent for the agent's own subagents. */
export type EndedRun = { toolCallId: string; name: string; status: "done" | "failed" | "stopped"; durationMs?: number; report?: string; machine?: string };

/**
 * The subagent runs of a session, whichever turn started them: a tree, each run's `parentRunId` the run whose agent
 * started it (none: the main agent). Each change is merged and written whole as a `data-subagent` part to where the run's
 * reply is (its `Writer`): its turn's while that runs, after it `outside` (a patch); a run started by another takes its
 * parent's. The rules of the tree are here and only here:
 *  - a run's status is its own record's; a run that ends (any way) stops the runs under it that still run, never an
 *    ancestor or a sibling (a background run under one that finished goes on: it is its own background work);
 *  - a turn's `settle` stops the runs it still holds, except a delegated one and, when the turn finished normally, a
 *    background one and what runs under it, which go on out of turn;
 *  - `ended` hears of a background run its agent ended (not one the host stopped, and not one that ended inside a run
 *    that still runs: its parent hears of that, the agent only of the parent).
 */
export function subagentRuns(outside: (run: string, chunks: AgentChunk[]) => void, changed: () => void = () => {}, ended: (run: EndedRun) => void = () => {}) {
  const runs = new Map<string, { run: Subagent; write: Writer }>();
  /** The runs started by `id`'s agent, as far as known. */
  const under = (id: string) => [...runs.entries()].filter(([, { run }]) => run.parentRunId === id).map(([child]) => child);
  /** `id`'s ancestors, nearest first (a parent loop is cut where it closes). */
  function above(id: string) {
    const chain: string[] = [];
    for (let parent = runs.get(id)?.run.parentRunId; parent && parent !== id && !chain.includes(parent); parent = runs.get(parent)?.run.parentRunId) chain.push(parent);
    return chain;
  }
  const running = (id: string) => runs.get(id)?.run.status === "running";
  const change = ({ type: _, toolCallId, ...patch }: SubagentEvent, home?: Writer, byHost = false) => {
    const before = runs.get(toolCallId);
    // A run is its parent's: set when it starts, never moved, never its own (or a descendant's) child.
    const parentRunId = before ? before.run.parentRunId : patch.parentRunId && patch.parentRunId !== toolCallId && !above(patch.parentRunId).includes(toolCallId) ? patch.parentRunId : undefined;
    // A delegated run no reply holds in memory (after a restart) is patched onto the reply that holds it.
    const write = before?.write ?? home ?? (parentRunId ? runs.get(parentRunId)?.write : undefined) ?? (patch.origin === "delegated" ? (chunks: AgentChunk[]) => outside(toolCallId, chunks) : undefined);
    if (!write) return;
    // A delegated run's event is its whole record, written by the follower that drives it: fields it omits are cleared.
    const delegated = patch.origin === "delegated";
    const next = known({ ...patch, parentRunId });
    const run: Subagent = delegated ? { status: "running", ...next, startedAt: patch.startedAt ?? before?.run.startedAt ?? Date.now() } : { status: "running", startedAt: Date.now(), ...before?.run, ...next };
    const over = run.status !== "running" && before?.run.status === "running";
    if (over && !run.endedAt) run.endedAt = Date.now();
    runs.set(toolCallId, { run, write });
    write([{ type: "data-subagent", id: toolCallId, data: run }]);
    if (over) {
      // What was started under it does not outlast it (a background run does, unless it was stopped or failed).
      for (const child of under(toolCallId)) {
        const kept = runs.get(child)?.run;
        if (kept?.status === "running" && kept.origin !== "delegated" && !(kept.background && run.status === "done")) change({ type: "koi-subagent", toolCallId: child, status: "stopped" }, undefined, true);
      }
      // A delegated run's end is the delegation's to report (it wakes the agent whatever the runtime does).
      if (run.background && !byHost && !delegated && run.status !== "running" && !above(toolCallId).some(running)) ended({ toolCallId, name: runName(run).title, status: run.status, durationMs: runMs(run), report: run.result ?? run.error });
    }
    changed();
  };
  const live = () => [...runs.values()].some(({ run }) => run.status === "running" && run.background && run.origin !== "delegated");
  return {
    /** A turn's runs, written to `write`. */
    turn(write: Writer) {
      return {
        change: (event: SubagentEvent) => change(event, write),
        /** The turn ended: its runs that do not go on stop, and the rest are written out of turn from now on. */
        settle(finished: boolean) {
          /** Whether the run goes on out of turn: delegated, or background (or under one that does) after a normal finish. */
          const goes = (id: string): boolean => {
            const run = runs.get(id)?.run;
            return !!run && run.status === "running" && (run.origin === "delegated" || (finished && (run.background === true || (!!run.parentRunId && goes(run.parentRunId)))));
          };
          for (const [id, entry] of [...runs]) {
            if (entry.write !== write) continue;
            if (running(id) && !goes(id)) change({ type: "koi-subagent", toolCallId: id, status: "stopped" }, undefined, true);
            const kept = runs.get(id);
            if (kept) runs.set(id, { ...kept, write: (chunks) => outside(id, chunks) });
          }
        },
      };
    },
    /** A change to a run of an earlier turn; none to a run not known (one under a known run is that run's). */
    news: (event: SubagentEvent) => change(event),
    /** `event` written to the open turn's reply, or (no turn holds the run) onto the reply that holds it. */
    report: (event: SubagentEvent, home?: Writer) => change(event, home),
    /** Where `run`'s steps go, unless that is `except` (the reply being written): none then, or when the run is not known. */
    home(run: string, except?: Writer) {
      const { write } = runs.get(run) ?? {};
      return write !== except ? write : undefined;
    },
    /** Whether a run goes on in the background. */
    live,
    /** What `run` is called, once known. */
    name: (run: string) => { const known = runs.get(run); return known && runName(known.run).title; },
    /** Whether `run` is running. */
    running,
    /** Whether `run` is running in the background: it outlives the turn that holds it. */
    background: (run: string) => running(run) && runs.get(run)?.run.background === true,
    /** Every run still going stops, with `error`. */
    stopAll(error: string) {
      for (const [toolCallId, { run }] of [...runs]) if (run.status === "running" && run.origin !== "delegated") change({ type: "koi-subagent", toolCallId, status: "stopped", error }, undefined, true);
    },
  };
}

/**
 * What the runs that outlived their turn report: a step (a part nested under its run) as chunks written where its run's
 * reply is. Steps come whole (`atomic`): each patch stands alone, with no stream held open between them.
 */
export function outsideSteps(isDynamic: (toolName: string) => boolean) {
  const chunks = harnessChunks(isDynamic);
  const repair = repairOrder();
  const words = new Map<string, { start: AgentChunk; delta: string }>();
  return (part: HarnessV1StreamPart): AgentChunk[] =>
    repair(part).flatMap(chunks.map).flatMap((chunk): AgentChunk[] => {
      switch (chunk.type) {
        case "text-start": case "reasoning-start":
          words.set(chunk.id, { start: chunk, delta: "" });
          return [];
        case "text-delta": case "reasoning-delta": {
          const held = words.get(chunk.id);
          if (held) held.delta += chunk.delta;
          return [];
        }
        case "text-end": case "reasoning-end": {
          const held = words.get(chunk.id);
          words.delete(chunk.id);
          return held ? [held.start, { type: chunk.type === "text-end" ? "text-delta" : "reasoning-delta", id: chunk.id, delta: held.delta }, chunk] : [];
        }
        case "tool-input-start": case "tool-input-delta":
          return [];
        default:
          return [chunk];
      }
    });
}

/** A request's state as its `data-question` part: the same id replaces it in place. */
export const questionChunk = (id: string, data: QuestionState): AgentChunk => ({ type: "data-question", id, data });

/** A turn's `finish` with usage, cost and the harness's metadata as message metadata; `turn` adds what the transport knows. */
export function finishOf(part: Part<"finish">, turn: Pick<AgentMetadata, "model" | "reportedModel" | "durationMs" | "completedAt">): AgentChunk {
  const { inputTokenDetails, outputTokenDetails, raw, ...counts } = asLanguageModelUsage(part.totalUsage);
  const parsedRaw = jsonObject.safeParse(raw && known(raw));
  const usage = known({
    ...counts,
    inputTokenDetails: known(inputTokenDetails),
    outputTokenDetails: known(outputTokenDetails),
    raw: parsedRaw.success ? parsedRaw.data : undefined,
  });
  const parsed = providerMetadataSchema.safeParse(part.harnessMetadata ?? {});
  const providerMetadata = parsed.success && Object.keys(parsed.data).length ? parsed.data : undefined;
  const claude = providerMetadata?.["claude-code"];
  const reportedModel = claude?.modelId ?? turn.reportedModel;
  return {
    type: "finish",
    finishReason: part.finishReason.unified,
    messageMetadata: known({ ...turn, model: reportedModel ?? turn.model, reportedModel, usage, costUsd: claude?.costUsd, providerMetadata }),
  };
}

/** `value` without its undefined fields; none when nothing is left. */
export function known<T extends object>(value: T): Partial<T> | undefined {
  const kept: Partial<T> = {};
  let any = false;
  for (const key in value) if (value[key] !== undefined) (kept[key] = value[key]), (any = true);
  return any ? kept : undefined;
}
