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

// Where other areas still import these from; they live in their own modules now.
/** @deprecated phase 2: import from ./scope */
export { ToolScope, resolvePath, shortPath } from "./scope";
/** @deprecated phase 2: import from ./file-changes */
export { Counts, changesOf, type FileChange, lineCounts } from "./file-changes";
/** @deprecated phase 2: import from ./runs */
export { elapsed, runFacts, runLive, stepTitle, stepsSaid, subagentStates, ticking } from "./runs";
/** @deprecated phase 2: import from ./approval */
export { type Approve, approvalKeys, approvalPending, denyPending } from "./approval";
/** @deprecated phase 2: import from ./row */
export { Row, cardClass } from "./row";
