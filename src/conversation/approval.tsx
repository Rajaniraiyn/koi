// Approval bar. While shown, Mod+Return allows and Escape denies from anywhere in the window; the newest binding of a
// key wins, so the composer's Mod+Return and the session's Escape yield (`approvalPending`, `src/lib/approval.ts`). A focused text area
// swallows Escape, so the composer forwards it (`denyPending`). A press answers with its haptic (`feedback.ts`); the
// keys answer without one, as no finger is there.
import { effect, keymap } from "nsh";
import { Toolbar } from "nsh/base";
import type { ApprovalDecision } from "../host";
import { approvalKeys, holdApproval } from "../lib/approval";
import { Button, inDialogOrder } from "../ui/button";
import { feedback } from "../ui/feedback";

export type Approve = (approvalId: string, decision: ApprovalDecision) => void;

// In the system's dialog order: Allow last, or first on Windows.
const answers: { decision: ApprovalDecision; label: string; variant: "secondary" | "primary"; shortcut?: string }[] = inDialogOrder([
  { decision: "deny", label: "Deny", variant: "secondary", shortcut: approvalKeys.deny },
  { decision: "allow-session", label: "Allow for session", variant: "secondary" },
  { decision: "allow", label: "Allow", variant: "primary", shortcut: approvalKeys.allow },
] as const);

export function ApprovalBar(props: { id: string; onApprove: Approve; allowSession?: boolean }) {
  effect(() => {
    const id = props.id;
    const deny = () => props.onApprove(id, "deny");
    const unbind = [
      keymap.bind(approvalKeys.allow, () => props.onApprove(id, "allow"), { when: "always", overFocused: true }),
      keymap.bind(approvalKeys.deny, deny, { when: "always" }),
    ];
    const release = holdApproval(deny);
    return () => {
      unbind.forEach((off) => off());
      release();
    };
  });
  return (
    <Toolbar accessibilityLabel="Approval" class="flex-row flex-wrap justify-end gap-2">
      <Each of={props.allowSession === false ? answers.filter(({ decision }) => decision !== "allow-session") : answers} key={(answer) => answer.decision}>
        {(answer) => <Button label={answer().label} variant={answer().variant} shortcut={answer().shortcut} onPress={() => (props.onApprove(props.id, answer().decision), feedback.approvalAnswered(answer().decision !== "deny"))} />}
      </Each>
    </Toolbar>
  );
}
