// A tool call waiting for the user: Allow, Allow for session, Deny. While the
// bar is shown its keys are bound from anywhere in the window (the composer
// too): Mod+Return allows, as it sends from the composer; Escape denies, and
// gives way to what has the focus and keeps it (an open menu, a popover, a
// dialog, a text field). A text area would keep Escape from the binding, so the
// composer hands it on (`denyPending`). Other bindings of those keys (the
// composer's Mod+Return, the session's Escape that stops the turn) stand aside
// meanwhile, as the newest binding of a key wins (`approvalPending`).
import { effect, keymap, signal, untracked } from "nsh";
import { Toolbar } from "nsh/base";
import type { ApprovalDecision } from "../host";
import { Button, inDialogOrder } from "../ui/button";

/** Answers a tool approval: this call, like calls for the rest of the session, or no. */
export type Approve = (approvalId: string, decision: ApprovalDecision) => void;

/** The keys that answer a pending approval, the same in a browser (which keeps neither). */
export const approvalKeys = { allow: "mod+enter", deny: "escape" } as const;

/** The denials of the shown approvals, the newest last. */
const waiting = signal<(() => void)[]>([]);
/** Whether a shown tool call waits for approval, so its keys are bound. */
export const approvalPending = () => waiting().length > 0;
/** Denies the newest call waiting: the composer's Escape while it has the focus. */
export const denyPending = () => waiting().at(-1)?.();

/** The answers, in the system's order: Allow last, or first on Windows. */
const answers: { decision: ApprovalDecision; label: string; variant: "secondary" | "primary"; shortcut?: string }[] = inDialogOrder([
  { decision: "deny", label: "Deny", variant: "secondary", shortcut: approvalKeys.deny },
  { decision: "allow-session", label: "Allow for session", variant: "secondary" },
  { decision: "allow", label: "Allow", variant: "primary", shortcut: approvalKeys.allow },
] as const);

/** The answers to approval `id`, with their keys bound for as long as they are shown. */
export function ApprovalBar(props: { id: string; onApprove: Approve }) {
  effect(() => {
    const id = props.id;
    const deny = () => props.onApprove(id, "deny");
    const unbind = [
      keymap.bind(approvalKeys.allow, () => props.onApprove(id, "allow"), { when: "always", overFocused: true }),
      keymap.bind(approvalKeys.deny, deny, { when: "always" }),
    ];
    untracked(() => waiting.update((all) => [...all, deny]));
    return () => {
      unbind.forEach((off) => off());
      untracked(() => waiting.update((all) => all.filter((one) => one !== deny)));
    };
  });
  return (
    <Toolbar accessibilityLabel="Approval" class="flex-row flex-wrap justify-end gap-2">
      <Each of={answers} key={(answer) => answer.decision}>
        {(answer) => <Button label={answer().label} variant={answer().variant} shortcut={answer().shortcut} onPress={() => props.onApprove(props.id, answer().decision)} />}
      </Each>
    </Toolbar>
  );
}
