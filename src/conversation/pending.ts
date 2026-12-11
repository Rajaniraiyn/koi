// What a session waits on the user for, in one queue: every tool approval and every question its main agent and its
// subagents (background ones too) have raised and nobody answered, oldest first. The transcript's parts are the one
// source of truth: this reads them, never copies them, so answering through the dock or the inline part resolves both.
import { computed, type Accessor } from "nsh";
import type { Host } from "../host";
import { type AgentMessage, type AgentPart, parentOf, runIndex, type ToolPart } from "../host/messages";
import { runName } from "../harness/subagent";
import type { QuestionState } from "../harness/question";
import { sameItems } from "../lib/same";

type Asking = Extract<ToolPart, { state: "approval-requested" }>;

/** One thing waiting for the user. `from`: the subagent that raised it (its run's name); none: the main agent. */
export type PendingItem = { key: string; from?: string } & (
  | { kind: "approval"; id: string; part: Asking }
  | { kind: "question"; id: string; state: QuestionState }
);

/** An item not yet told who raised it: `parent` is the run its approval is a step of; a question names its own agent. */
type Found = { make: (from?: string) => PendingItem; parent?: string; agent?: string };

const isAsking = (part: AgentPart): part is Asking =>
  (part.type === "dynamic-tool" || part.type.startsWith("tool-")) && "state" in part && part.state === "approval-requested";

/** A reply's own pending parts, kept per reply object: a streamed chunk changes one reply, so the rest cost a lookup. */
const found = new WeakMap<AgentMessage, readonly Found[]>();
function foundIn(message: AgentMessage): readonly Found[] {
  const known = found.get(message);
  if (known) return known;
  const parts: Found[] = [];
  if (message.role === "assistant") {
    for (const part of message.parts) {
      if (isAsking(part)) parts.push({ make: (from) => ({ key: `approval:${part.approval.id}`, from, kind: "approval", id: part.approval.id, part }), parent: parentOf(part) });
      else if (part.type === "data-question" && part.id && part.data.status === "pending") {
        const id = part.id;
        const state = part.data;
        parts.push({ make: (from) => ({ key: `question:${id}`, from, kind: "question", id, state }), agent: state.agent });
      }
    }
  }
  found.set(message, parts);
  return parts;
}

/** The pending items of `messages` in the order they were raised, each with who raised it. */
export function pendingIn(messages: readonly AgentMessage[]): PendingItem[] {
  const items: PendingItem[] = [];
  let runs: ReturnType<typeof runIndex> | undefined;
  for (const message of messages) {
    for (const { make, parent, agent } of foundIn(message)) {
      // A question names its own subagent; an approval is a step of a run, whose record names it.
      let from = agent;
      if (parent) {
        const run = (runs ??= runIndex(messages)).get(parent);
        from = runName(run?.info, run?.call?.input).title;
      }
      items.push(make(from));
    }
  }
  return items;
}

const same = (a: PendingItem, b: PendingItem) =>
  a.key === b.key && a.from === b.from && (a.kind === "approval" ? b.kind === "approval" && a.part === b.part : b.kind === "question" && a.state === b.state);

/** The session's queue, a value that changes only when an item comes, goes, changes or finds its name. */
export function pendingQueue(host: () => Host, session: () => string): Accessor<readonly PendingItem[]> {
  return computed(() => pendingIn(host().chat(session()).messages), {
    equals: (a, b) => sameItems(a, b) || (a.length === b.length && a.every((item, index) => same(item, b[index]))),
  });
}

let front: (() => void) | undefined;
/** The dock shown says how to bring the user to its front card (the inline "Answer below" presses it). */
export function registerPending(focus: () => void) {
  front = focus;
  return () => {
    if (front === focus) front = undefined;
  };
}
export const focusPending = () => front?.();
