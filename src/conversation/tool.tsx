import { startsSubagent, type ToolPart } from "../host/messages";
import type { Approve } from "./approval";
import { SubagentCall } from "./subagent-call";
import { ToolRow } from "./tool-row";

export type { ToolPart };

export function Tool(props: { part: ToolPart; onApprove: Approve }) {
  return (
    <If when={startsSubagent(props.part) && props.part.state !== "approval-requested"} else={<ToolRow part={props.part} onApprove={props.onApprove} />}>
      <SubagentCall part={props.part} onApprove={props.onApprove} />
    </If>
  );
}
