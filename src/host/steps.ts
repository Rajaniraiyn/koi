// A finished reply's subagent steps as a device first holds them: previews, the way a tool's body is (`ToolBody`). A page of
// history over the wire carries each run's last step and a record of how many it left out; the whole steps are read when a
// view of that run opens (`Host.steps`) and put in the reply's place (`completeRun`).
import { z } from "zod";
import { type AgentMessage, type AgentPart, isToolPart, parentOf, startsSubagent } from "./messages";

/** What a previewed run's last kept step says of the rest: how many steps of the run the reply left out, and the reply's place in the store, where the whole run is read. */
export type Elided = { steps: number; ordinal: number };

function metadataOf(part: AgentPart) {
  if ("callProviderMetadata" in part) return part.callProviderMetadata;
  if ("providerMetadata" in part) return part.providerMetadata;
  return undefined;
}

/** `part` as the step of its run that others were left out before. A part that carries no metadata (a steering message) has no run, so it stays as it is. */
function marked(part: AgentPart, elided: Elided): AgentPart {
  if ("callProviderMetadata" in part) return { ...part, callProviderMetadata: { ...part.callProviderMetadata, koi: { ...part.callProviderMetadata?.koi, elided } } };
  if ("providerMetadata" in part) return { ...part, providerMetadata: { ...part.providerMetadata, koi: { ...part.providerMetadata?.koi, elided } } };
  return part;
}

const elidedSchema = z.object({ steps: z.number(), ordinal: z.number() });

/** What `part` says of the steps of its run left out before it; none for a step as it was. */
export const elidedOf = (part: AgentPart): Elided | undefined => elidedSchema.safeParse(metadataOf(part)?.koi?.elided).data;

/** The runs of `message` whose steps it holds only a preview of. */
export const previewedRuns = (message: AgentMessage): string[] => [...new Set(message.parts.flatMap((part) => {
  const run = elidedOf(part) && parentOf(part);
  return run ? [run] : [];
}))];

const waiting = (part: AgentPart) => isToolPart(part) && part.state === "approval-requested";

/**
 * `message` (the reply at `ordinal` of its session) with each run's steps cut to what a collapsed row reads: the run's last
 * tool step (its line), the calls that start nested runs (the tree), and what waits on the user. The step that stays says
 * how many went; the run's record counts its tool uses as many as the whole run had. A run with no record, or a message
 * that is not a reply, stays whole. Whatever a call holds stays as the store gave it (its output may be a preview itself).
 */
export function previewSteps(message: AgentMessage, ordinal: number): AgentMessage {
  if (message.role !== "assistant") return message;
  const recorded = new Set(message.parts.flatMap((part) => (part.type === "data-subagent" && part.id ? [part.id] : [])));
  const own = new Map<string, number[]>();
  message.parts.forEach((part, index) => {
    const run = parentOf(part);
    if (run && recorded.has(run)) own.set(run, [...(own.get(run) ?? []), index]);
  });
  const dropped = new Set<number>();
  const last = new Map<string, { at: number; left: number; calls: number }>();
  for (const [run, indices] of own) {
    const kept = indices.findLast((index) => isToolPart(message.parts[index])) ?? indices.at(-1) ?? -1;
    const cut = indices.filter((index) => index !== kept && !startsSubagent(message.parts[index]) && !waiting(message.parts[index]));
    if (!cut.length) continue;
    cut.forEach((index) => dropped.add(index));
    last.set(run, { at: kept, left: cut.length, calls: indices.filter((index) => isToolPart(message.parts[index])).length });
  }
  if (!dropped.size) return message;
  const marks = new Map([...last.values()].map(({ at, left }) => [at, left]));
  const counts = new Map(last);
  const parts = message.parts.flatMap((part, index): AgentPart[] => {
    if (dropped.has(index)) return [];
    const left = marks.get(index);
    if (left !== undefined) return [marked(part, { steps: left, ordinal })];
    const run = part.type === "data-subagent" ? part.id : undefined;
    const counted = run ? counts.get(run) : undefined;
    if (part.type === "data-subagent" && counted) return [{ ...part, data: { ...part.data, usage: { ...part.data.usage, toolUses: Math.max(part.data.usage?.toolUses ?? 0, counted.calls) } } }];
    return [part];
  });
  return { ...message, parts };
}

/** The parts of `message` that are steps of `run`, in order. */
export const stepsOf = (message: AgentMessage, run: string): AgentPart[] => message.parts.filter((part) => parentOf(part) === run);

/** `message` with the steps of `run` it holds replaced by `steps`, the whole run, where its first kept step stood. */
export function completeRun(message: AgentMessage, run: string, steps: AgentPart[]): AgentMessage {
  const at = message.parts.findIndex((part) => parentOf(part) === run);
  if (at < 0) return message;
  const parts = message.parts.flatMap((part, index): AgentPart[] => (index === at ? steps : parentOf(part) === run ? [] : [part]));
  return { ...message, parts };
}
