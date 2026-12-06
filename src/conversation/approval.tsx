// Approval bar. While shown, Mod+Return allows and Escape denies from anywhere in the window; the newest binding of a
// key wins, so the composer's Mod+Return and the session's Escape yield (`approvalPending`). A focused text area
// swallows Escape, so the composer forwards it (`denyPending`). A press answers with its haptic (`feedback.ts`); the
// keys answer without one, as no finger is there.
import { effect, keymap, signal, untracked } from "nsh";
import { Toolbar } from "nsh/base";
import type { ApprovalDecision } from "../host";
import { Button, inDialogOrder } from "../ui/button";
import { feedback } from "../app/feedback";

export type Approve = (approvalId: string, decision: ApprovalDecision) => void;

export const approvalKeys = { allow: "mod+enter", deny: "escape" } as const;

// Denials of the shown approvals, newest last.
const waiting = signal<(() => void)[]>([]);
export const approvalPending = () => waiting().length > 0;
export const denyPending = () => waiting().at(-1)?.();

// In the system's dialog order: Allow last, or first on Windows.
const answers: { decision: ApprovalDecision; label: string; variant: "secondary" | "primary"; shortcut?: string }[] = inDialogOrder([
  { decision: "deny", label: "Deny", variant: "secondary", shortcut: approvalKeys.deny },
  { decision: "allow-session", label: "Allow for session", variant: "secondary" },
  { decision: "allow", label: "Allow", variant: "primary", shortcut: approvalKeys.allow },
] as const);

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
        {(answer) => <Button label={answer().label} variant={answer().variant} shortcut={answer().shortcut} onPress={() => (props.onApprove(props.id, answer().decision), feedback.approvalAnswered(answer().decision))} />}
      </Each>
    </Toolbar>
  );
}
