// An agent's tool call, drawn: a subagent's as its run in a line (`subagent-call`),
// any other as a row (`tool-row`) whose look is its tool's entry of `tool-views`
// and whose approval is answered in place (`approval`). A tool's detail is built
// from nsh's own elements (`tool-blocks`): a command's output in a terminal, edits
// in a diff view, a plan as a to-do list, what a page or an agent said as Markdown.
import { startsSubagent, type ToolPart } from "../host/messages";
import type { Approve } from "./approval";
import { SubagentCall } from "./subagent-call";
import { ToolRow } from "./tool-row";

export type { ToolPart };

/** A tool call's row: a subagent's as its run, any other as itself. */
export function Tool(props: { part: ToolPart; onApprove: Approve }) {
  return (
    <If when={startsSubagent(props.part) && props.part.state !== "approval-requested"} else={<ToolRow part={props.part} onApprove={props.onApprove} />}>
      <SubagentCall part={props.part} onApprove={props.onApprove} />
    </If>
  );
}
