// What a chat's views read about its replies, kept as they change rather than worked out again from the list at each chunk:
// the runs by id (`LiveRuns`), what waits on the user (`LiveNeeds`, `needs.ts`) and the prompts (`users`). The chat advances
// them as each change is published (`ChatIndex.advance`, inside the same batch that publishes the list), knowing which
// replies it replaced, so a streamed chunk costs what the changed reply holds, whatever the session does.
//
// Readers are keyed: a view reads one run (`get(id)`, `kids(id)`) and wakes when that run changed, not when any reply did.
import { signal, type Signal } from "nsh";
import { type AgentMessage, type RunSource, RunIndex, runIndex } from "./messages";
import { sameItems } from "../lib/same";
import type { ChatView } from "./chat-state";
import { LiveNeeds, pendingIn } from "./needs";

/** The runs of a live session as `RunSource`; each read is tracked by the run's own signal. */
export class LiveRuns implements RunSource {
  private index?: RunIndex;
  private readonly versions = new Map<string, Signal<number>>();
  private readonly top = signal(0);
  private readonly remotes = signal(0);

  constructor(private list: readonly AgentMessage[] = []) {}

  /** The index of the list now, built when first read. */
  private get now() {
    return (this.index ??= new RunIndex(this.list));
  }

  /** The replies the index has taken in since it was built (a budget test holds it to what changed). */
  get work() {
    return this.index?.work.messages ?? 0;
  }

  /** Makes the reader of run `id` wake when it changes. */
  private track(id: string) {
    (this.versions.get(id) ?? this.versions.set(id, signal(0)).get(id))?.();
  }

  get(id: string) {
    this.track(id);
    return this.now.get(id);
  }

  kids(id: string) {
    this.track(id);
    return this.now.kids(id);
  }

  roots() {
    this.top();
    return this.now.roots();
  }

  root(id: string) {
    // The ancestry is read run by run, so a change of any of them wakes the reader.
    const above = new Set([id]);
    for (let at = id; ; ) {
      const parent = this.get(at)?.info?.parentRunId;
      if (!parent || !this.get(parent) || above.has(parent)) return at;
      above.add(parent);
      at = parent;
    }
  }

  delegated(session: string) {
    this.remotes();
    return this.now.delegated(session);
  }

  holds(message: AgentMessage) {
    return this.now.holds(message);
  }

  /** Goes on to `next`, which replaced the replies at `changed` (none: anything), waking what read the runs that moved. */
  advance(next: readonly AgentMessage[], changed: ReadonlySet<number> | undefined) {
    const index = this.index;
    this.list = next;
    if (!index) return;
    if (changed && index.advance(next, changed)) {
      const moved = index.drain();
      for (const id of moved.ids) this.versions.get(id)?.update((n) => n + 1);
      if (moved.top) this.top.update((n) => n + 1);
      // A delegated run came, went or moved to another session on its machine.
      if (moved.ids.some((id) => index.get(id)?.info?.origin === "delegated" || !index.get(id))) this.remotes.update((n) => n + 1);
      return;
    }
    // A reply went or the order moved: the index is built again, and every reader of a run reads it anew.
    this.index = undefined;
    for (const version of this.versions.values()) version.update((n) => n + 1);
    this.top.update((n) => n + 1);
    this.remotes.update((n) => n + 1);
  }
}

/** The prompts among a chat's replies, kept as the list changes: a streamed chunk replaces a reply and moves none of them. */
class LiveUsers {
  private list?: Signal<readonly AgentMessage[]>;

  constructor(private messages: readonly AgentMessage[]) {}

  /** Tracked: changes only when a prompt comes, goes or is replaced. */
  read() {
    this.list ??= signal(this.messages.filter((message) => message.role === "user"), { equals: sameItems });
    return this.list();
  }

  advance(before: readonly AgentMessage[], next: readonly AgentMessage[], changed: ReadonlySet<number> | undefined) {
    this.messages = next;
    if (!this.list) return;
    if (changed && next.length >= before.length && ![...changed].some((at) => before[at]?.role === "user" || next[at]?.role === "user")) return;
    this.list.set(next.filter((message) => message.role === "user"));
  }
}

/** A chat's indexes, advanced together. */
export class ChatIndex {
  readonly runs = new LiveRuns();
  readonly needs = new LiveNeeds();
  private readonly prompts = new LiveUsers([]);
  private readonly tail = signal<string>();
  private list: readonly AgentMessage[] = [];

  /** The replies each index has read since it was built: a budget test holds them to what changed, whatever the session holds. */
  get work() {
    return { runs: this.runs.work, needs: this.needs.work.messages };
  }

  /** The id of the last reply (tracked): a view that asks whether a reply is the one being written wakes when that changes, not at each chunk. */
  last() {
    return this.tail();
  }

  /** The pending items, oldest first (tracked). */
  pending() {
    return this.needs.items(this.list, this.runs);
  }

  /** The prompts, oldest first (tracked). */
  users() {
    return this.prompts.read();
  }

  /** The chat published `next`, having replaced the replies at `changed` since the last list it published (none: anything). */
  advance(next: readonly AgentMessage[], changed: ReadonlySet<number> | undefined) {
    const before = this.list;
    this.list = next;
    this.runs.advance(next, changed);
    this.needs.advance(before, next, changed);
    this.prompts.advance(before, next, changed);
    this.tail.set(next.at(-1)?.id);
  }
}

/** The runs of `chat`: its own index (a reader of one run wakes when that run changed), else the index of its list (a reader wakes with the list; the same list is one index). */
export const runsOf = (chat: ChatView): RunSource => chat.index?.runs ?? runIndex(chat.messages);

/** What waits on the user in `chat` (tracked), oldest first. */
export const pendingOf = (chat: ChatView) => (chat.index ? chat.index.pending() : pendingIn(chat.messages));

/** The prompts of `chat` (tracked), oldest first. */
export const usersOf = (chat: ChatView) => (chat.index ? chat.index.users() : chat.messages.filter((message) => message.role === "user"));

/** The id of the last reply of `chat` (tracked). */
export const lastOf = (chat: ChatView) => (chat.index ? chat.index.last() : chat.messages.at(-1)?.id);
