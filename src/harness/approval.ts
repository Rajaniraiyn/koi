import { z } from "zod";
import { approvalDecisions, type ApprovalDecision } from "./define";

const approvalSchema = z.object({
  decisions: z.array(z.enum(approvalDecisions)).nonempty(),
  cancel: z.boolean().optional(),
});

export type Approval = { decisions: readonly ApprovalDecision[]; cancel?: boolean };

/** The same request choices govern the host and the AI SDK's persisted approval descriptor. */
export function approvalOf(descriptor: unknown, allowSession = false): Approval {
  const parsed = approvalSchema.safeParse(descriptor);
  return parsed.success ? parsed.data : { decisions: allowSession ? approvalDecisions : ["allow", "deny"] };
}

export function approvalMetadata(decisions: readonly ApprovalDecision[], cancel = false, reason?: string | null) {
  return { koi: { approval: { decisions: [...decisions], cancel }, ...(reason ? { approvalReason: reason } : {}) } };
}
