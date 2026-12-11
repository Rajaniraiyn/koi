// What a device is sent of a followed chat's stream: the chunks of the views it holds, nothing for the rest. The host's turn
// is one stream of chunks, the steps of every subagent and background run among the session's own; a device that shows the
// conversation wants the runs' records and what waits on the user, and a run's steps only while a view of that run is open.
import type { ProviderMetadata } from "ai";
import type { AgentChunk } from "../host/messages";

/** What a device follows now: whether the steps of a run, and the live output of a tool call, are wanted. */
export type Interest = { run(run: string): boolean; output(tool: string): boolean };

/** The run a chunk's metadata says it is a step of (`nested`). */
function parentIn(metadata: ProviderMetadata | undefined) {
  const id = metadata?.koi?.parentToolCallId;
  return typeof id === "string" ? id : undefined;
}

/**
 * A filter over one stream's chunks, for the device that asked, in the order they come: `through(chunk)` is what to send of
 * it, now. A step of a run nobody follows is dropped, except that a call that asks the user (an approval) arrives with the
 * start it needs and goes on (`needs`: the pinned approvals dock reads it for every run). A live output (a `preliminary`
 * result) is sent only while its row is open (`output`); the call's final result always is.
 */
export function viewFilter(interest: Interest) {
  /** The run each text, reasoning and call id is a step of, once a chunk of it said so. */
  const owners = new Map<string, string>();
  /** The start of each call of a run nobody follows, kept until it asks, for the device must have it before the approval. */
  const held = new Map<string, AgentChunk[]>();
  /** Calls of an unfollowed run the device was told of because they asked: the rest of their chunks (an answer, a result) go too. */
  const asked = new Set<string>();

  return function through(chunk: AgentChunk): AgentChunk[] {
    switch (chunk.type) {
      case "text-start": case "text-delta": case "text-end": case "reasoning-start": case "reasoning-delta": case "reasoning-end": {
        const run = parentIn(chunk.providerMetadata) ?? owners.get(chunk.id);
        if (!run) return [chunk];
        if (chunk.type.endsWith("-end")) owners.delete(chunk.id);
        else owners.set(chunk.id, run);
        return interest.run(run) ? [chunk] : [];
      }
      case "tool-input-start": case "tool-input-available": case "tool-input-error": case "tool-input-delta":
      case "tool-output-available": case "tool-output-error": case "tool-output-denied": case "tool-approval-request": {
        const id = chunk.toolCallId;
        const run = ("providerMetadata" in chunk ? parentIn(chunk.providerMetadata) : undefined) ?? owners.get(id);
        const live = chunk.type === "tool-output-available" && chunk.preliminary === true;
        if (live && !interest.output(id)) return [];
        if (!run) return [chunk];
        owners.set(id, run);
        if (chunk.type === "tool-approval-request") {
          asked.add(id);
          const start = held.get(id) ?? [];
          held.delete(id);
          return [...start, chunk];
        }
        if (interest.run(run) || asked.has(id)) {
          if (chunk.type === "tool-output-available" && !live || chunk.type === "tool-output-error") held.delete(id);
          return [chunk];
        }
        if (chunk.type === "tool-input-start" || chunk.type === "tool-input-available") held.set(id, [...(held.get(id) ?? []), chunk]);
        else if (chunk.type === "tool-output-available" || chunk.type === "tool-output-error" || chunk.type === "tool-output-denied") held.delete(id);
        return [];
      }
      default:
        return [chunk];
    }
  };
}

/** `next` folded into `last` when the two say one thing: words of one part, a call's input, its live output (the latest wins). */
export function merged(last: AgentChunk | undefined, next: AgentChunk): AgentChunk | undefined {
  if (!last) return undefined;
  if ((last.type === "text-delta" || last.type === "reasoning-delta") && next.type === last.type && next.id === last.id) return { ...last, delta: last.delta + next.delta };
  if (last.type === "tool-input-delta" && next.type === "tool-input-delta" && next.toolCallId === last.toolCallId) return { ...last, inputTextDelta: last.inputTextDelta + next.inputTextDelta };
  if (last.type === "tool-output-available" && last.preliminary && next.type === "tool-output-available" && next.toolCallId === last.toolCallId) return next;
  return undefined;
}
