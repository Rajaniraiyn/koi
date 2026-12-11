// What a session waits on the user for: every tool approval and every question its main agent and its subagents (background
// ones too) have raised and nobody answered, oldest first. The transcript's parts are the one source of truth: this reads
// them, never copies them, so answering through the dock or the inline part resolves both.
//
// A live session keeps the index as its replies change (`LiveNeeds`, advanced by the chat as each change is published):
// a streamed chunk replaces one reply, so only that reply is read again, whatever the session holds, and the pending
// items of the rest are the ones it already has. `pendingIn` is the same answer worked out from a list at once.
import { signal } from "nsh";
import { runName } from "../harness/subagent";
import type { QuestionState } from "../harness/question";
import { type AgentMessage, type AgentPart, parentOf, type RunSource, runIndex, type ToolPart } from "./messages";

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

/** The items `messages` hold, told who raised them by `runs` (read lazily: most replies hold none). */
function itemsOf(messages: Iterable<AgentMessage>, runs: () => Pick<RunSource, "get">): PendingItem[] {
  const items: PendingItem[] = [];
  for (const message of messages) {
    for (const { make, parent, agent } of foundIn(message)) {
      // A question names its own subagent; an approval is a step of a run, whose record names it.
      let from = agent;
      if (parent) {
        const run = runs().get(parent);
        from = runName(run?.info, run?.call?.input).title;
      }
      items.push(make(from));
    }
  }
  return items;
}

/** The pending items of `messages` in the order they were raised, each with who raised it. */
export function pendingIn(messages: readonly AgentMessage[]): PendingItem[] {
  let runs: ReturnType<typeof runIndex> | undefined;
  return itemsOf(messages, () => (runs ??= runIndex(messages)));
}

/**
 * The replies of a live session that hold something pending, kept as the replies change. Read by `items`, which wakes its
 * reader when a reply that holds, or held, an item changed; a chunk of a reply with none wakes nothing.
 */
export class LiveNeeds {
  /** What this index has read: replies scanned for pending parts (a budget test holds it to what changed). */
  readonly work = { messages: 0 };
  /** The replies that hold an item, with their place in the list. */
  private holders?: Map<AgentMessage, number>;
  private readonly version = signal(0);

  /** The items, oldest first, in `messages`; `runs` says who raised an approval (read where an item needs it). */
  items(messages: readonly AgentMessage[], runs: Pick<RunSource, "get">): PendingItem[] {
    this.version();
    this.holders ??= this.scan(messages);
    return itemsOf([...this.holders].sort((a, b) => a[1] - b[1]).map(([message]) => message), () => runs);
  }

  /** Takes in a change `changed` made (the indexes of the replies it replaced or appended; none: any). */
  advance(before: readonly AgentMessage[], next: readonly AgentMessage[], changed: ReadonlySet<number> | undefined) {
    const holders = this.holders;
    if (!holders) return;
    if (!changed || next.length < before.length) {
      this.holders = undefined;
      this.version.update((n) => n + 1);
      return;
    }
    let moved = false;
    for (const at of changed) {
      const was = before[at];
      const now = next[at];
      if (was === now) continue;
      if (was && holders.delete(was)) moved = true;
      if (now && this.holds(now)) {
        holders.set(now, at);
        moved = true;
      }
    }
    if (moved) this.version.update((n) => n + 1);
  }

  private holds(message: AgentMessage) {
    this.work.messages++;
    return foundIn(message).length > 0;
  }

  private scan(messages: readonly AgentMessage[]) {
    const holders = new Map<AgentMessage, number>();
    messages.forEach((message, at) => this.holds(message) && holders.set(message, at));
    return holders;
  }
}
