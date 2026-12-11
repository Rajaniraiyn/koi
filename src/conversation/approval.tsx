// Approval bar. While shown, Mod+Return allows and Escape denies from anywhere in the window; the newest binding of a
// key wins, so the composer's Mod+Return and the session's Escape yield (`approvalPending`, `src/lib/approval.ts`). A focused text area
// swallows Escape, so the composer forwards it (`denyPending`). A press answers with its haptic (`feedback.ts`); the
// keys answer without one, as no finger is there.
import { effect, keymap } from "nsh";
import { Toolbar } from "nsh/base";
import type { ApprovalDecision } from "../host";
import type { Approval } from "../harness/approval";
import { approvalKeys, holdApproval } from "../lib/approval";
import { focusComposer } from "../lib/focus";
import { Button, inDialogOrder } from "../ui/button";
import { feedback } from "../ui/feedback";

export type Approve = (approvalId: string, decision: ApprovalDecision) => void;

// In the system's dialog order: Allow last, or first on Windows.
const answers: { decision: ApprovalDecision; label: string; variant: "secondary" | "primary"; shortcut?: string }[] = inDialogOrder([
  { decision: "deny", label: "Deny", variant: "secondary", shortcut: approvalKeys.deny },
  { decision: "allow-session", label: "Allow for session", variant: "secondary" },
  { decision: "allow", label: "Allow", variant: "primary", shortcut: approvalKeys.allow },
] as const);

/** `afterAnswer`: where the focus goes once answered; by default back to the prompt, as the inline bar did. */
export function ApprovalBar(props: { id: string; onApprove: Approve; approval: Approval; afterAnswer?: () => void }) {
  effect(() => {
    const id = props.id;
    const deny = () => props.onApprove(id, "deny");
    const allow = props.approval.decisions.includes("allow") ? () => props.onApprove(id, "allow") : () => {};
    const refuse = props.approval.decisions.includes("deny") ? deny : () => {};
    const unbindAllow = keymap.bind(approvalKeys.allow, allow, { when: "always", overFocused: true });
    const unbindRefuse = keymap.bind(approvalKeys.deny, refuse, { when: "always" });
    const release = holdApproval(refuse);
    return () => {
      unbindAllow();
      unbindRefuse();
      release();
    };
  });
  // Answered, the bar goes with the button that had the focus: a desktop's goes back to the prompt, so typing goes on
  // (`focusComposer`); a phone's soft keyboard stays down.
  const choose = (decision: ApprovalDecision) => {
    props.onApprove(props.id, decision);
    feedback.approvalAnswered(decision !== "deny");
    (props.afterAnswer ?? focusComposer)();
  };
  return (
    <Toolbar accessibilityLabel="Approval" class="flex-row flex-wrap justify-end gap-2">
      <Each of={answers.filter(({ decision }) => props.approval.decisions.includes(decision))} key={(answer) => answer.decision}>
        {(answer) => <Button label={answer().decision === "deny" && props.approval.cancel ? "Cancel" : answer().label} variant={answer().variant} shortcut={answer().shortcut} onPress={() => choose(answer().decision)} />}
      </Each>
    </Toolbar>
  );
}
