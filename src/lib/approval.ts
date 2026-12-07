// The approvals shown, which the composer and the approval bar share: the bar's keys, and which approval the keys answer.
import { signal, untracked } from "nsh";

export const approvalKeys = { allow: "mod+enter", deny: "escape" } as const;

// Denials of the shown approvals, newest last.
const waiting = signal<(() => void)[]>([]);
export const approvalPending = () => waiting().length > 0;
export const denyPending = () => waiting().at(-1)?.();

/** An approval is shown, its `deny` what Escape answers; returns what to call when it is not. */
export function holdApproval(deny: () => void) {
  untracked(() => waiting.update((all) => [...all, deny]));
  return () => untracked(() => waiting.update((all) => all.filter((one) => one !== deny)));
}
