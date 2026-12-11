// What a session waits on the user for, in one queue: every tool approval and every question its main agent and its
// subagents (background ones too) have raised and nobody answered, oldest first. The transcript's parts are the one
// source of truth: this reads them, never copies them, so answering through the dock or the inline part resolves both.
import { computed, type Accessor } from "nsh";
import type { Host } from "../host";
import { pendingOf } from "../host/chat-index";
import { type PendingItem, pendingIn } from "../host/needs";
import { sameItems } from "../lib/same";

export { type PendingItem, pendingIn };

const same = (a: PendingItem, b: PendingItem) =>
  a.key === b.key && a.from === b.from && (a.kind === "approval" ? b.kind === "approval" && a.part === b.part : b.kind === "question" && a.state === b.state);

/** The session's queue, a value that changes only when an item comes, goes, changes or finds its name. */
export function pendingQueue(host: () => Host, session: () => string): Accessor<readonly PendingItem[]> {
  return computed(() => pendingOf(host().chat(session())), {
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
