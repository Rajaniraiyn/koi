// A tool call as a row of the timeline: its look from `tool-views`, its state
// from the AI SDK's part (input-streaming, input-available, approval-requested,
// approval-responded, output-available, output-error, output-denied), and what
// the state asks for. A call is closed to its line unless it needs the user (an
// approval) or until they close it: a failure, a plan or a question open by
// themselves. An approval is answered in place (`approval.tsx`); a failure's
// message and a denial's reason show under the row.
import { computed, signal, Text, View } from "nsh";
import { display } from "../settings/preferences";
import type { ToolPart } from "../host/messages";
import { Approve, ApprovalBar } from "./approval";
import { Counts, countsOf } from "./file-changes";
import { fileActions, withButtons } from "./file-actions";
import { Row } from "./row";
import { ToolScope, workspaceIn } from "./scope";
import { look } from "./tool-views";

/** What a call's row says after its title, while it is not simply done. */
const stateText: Record<ToolPart["state"], string | null> = {
  "input-streaming": "Running…",
  "input-available": "Running…",
  "approval-requested": "Needs approval",
  "approval-responded": "Running…",
  "output-available": null,
  "output-error": "Failed",
  "output-denied": "Denied",
};
/** An approval answered "no" is denied from then on, though the agent's own word comes a moment later. */
const stateOf = (part: ToolPart) => (part.state === "approval-responded" && !part.approval.approved ? "Denied" : stateText[part.state]);
const isRunning = (part: ToolPart) =>
  part.state === "input-streaming" || part.state === "input-available" || (part.state === "approval-responded" && part.approval.approved);

/** The reply a call is in (its id is the turn a changes panel shows), in the session's chat. */
const turnOf = (scope: ReturnType<typeof ToolScope>, toolCallId: string) =>
  scope?.host.chat(scope.session).messages.findLast((message) => message.parts.some((part) => "toolCallId" in part && part.toolCallId === toolCallId))?.id;

export function ToolRow(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  const error = () => (props.part.state === "output-error" ? props.part.errorText : undefined);
  const denial = () => (props.part.state === "output-denied" ? props.part.approval.reason : undefined);
  const approval = () => (props.part.state === "approval-requested" ? props.part.approval.id : undefined);
  /** The user's choice, once they open or close it. */
  const opened = signal<boolean>();
  const open = () => approval() !== undefined || (opened() ?? (error() !== undefined || shown().open === true || display().expandTools));
  // Kept while the part and the workspace stay the same: its views (a card, a terminal) are made once, not again at
  // each streamed word elsewhere in the reply. The workspace is read as a value, so the session list changing
  // (each turn) does not make every row's look again.
  const workspace = computed(() => workspaceIn(scope));
  const shown = computed(() => look(props.part, workspace()));
  const actions = computed(() => fileActions(scope, shown().file, () => turnOf(scope, props.part.toolCallId)));
  const counts = () => {
    const each = shown().file?.changed && props.part.state !== "approval-requested" ? countsOf(props.part) : undefined;
    return each && (each.added || each.removed) ? each : undefined;
  };
  return (
    <View class={approval() ? "gap-2 rounded-(--radius) border border-border bg-card px-3 py-2" : ""}>
      <Row
        icon={shown().icon}
        title={shown().title}
        mono={props.part.type === "tool-bash"}
        status={shown().status ?? stateOf(props.part)}
        failed={props.part.state === "output-error"}
        waiting={props.part.state === "approval-requested"}
        running={isRunning(props.part)}
        trailing={<If when={counts()}>{(each) => <Counts {...each()} />}</If>}
        detail={withButtons(shown().detail, shown().file?.changed ? actions() : undefined)}
        card={withButtons(shown().card, actions())}
        menu={actions()}
        open={open()}
        onToggle={() => opened.set(!open())}
      />
      <If when={error()}>{(text) => <Text class="line-clamp-4 pl-6 text-xs text-destructive">{text()}</Text>}</If>
      <If when={denial()}>{(text) => <Text class="line-clamp-4 pl-6 text-xs text-muted-foreground">{text()}</Text>}</If>
      <If when={approval()}>{(id) => <ApprovalBar id={id()} onApprove={props.onApprove} />}</If>
    </View>
  );
}
