import { computed, signal, Text, View } from "nsh";
import { display } from "../settings/preferences";
import type { ToolPart } from "../host/messages";
import { Approve, ApprovalBar } from "./approval";
import { Counts, countsOf } from "./file-changes";
import { fileActions, withButtons } from "./file-actions";
import { Row } from "./row";
import { ToolScope, workspaceIn } from "./scope";
import { look } from "./tool-views";

const stateText: Record<ToolPart["state"], string | null> = {
  "input-streaming": "Running…",
  "input-available": "Running…",
  "approval-requested": "Needs approval",
  "approval-responded": "Running…",
  "output-available": null,
  "output-error": "Failed",
  "output-denied": "Denied",
};
// A refused approval reads as denied before the agent's own word arrives.
const stateOf = (part: ToolPart) => (part.state === "approval-responded" && !part.approval.approved ? "Denied" : stateText[part.state]);
const isRunning = (part: ToolPart) =>
  part.state === "input-streaming" || part.state === "input-available" || (part.state === "approval-responded" && part.approval.approved);

/** The id of the reply holding a call, which is the turn the changes panel shows. */
const turnOf = (scope: ReturnType<typeof ToolScope>, toolCallId: string) =>
  scope?.host.chat(scope.session).messages.findLast((message) => message.parts.some((part) => "toolCallId" in part && part.toolCallId === toolCallId))?.id;

export function ToolRow(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  const error = () => (props.part.state === "output-error" ? props.part.errorText : undefined);
  const denial = () => (props.part.state === "output-denied" ? props.part.approval.reason : undefined);
  const approval = () => (props.part.state === "approval-requested" ? props.part.approval.id : undefined);
  const opened = signal<boolean>();
  const open = () => approval() !== undefined || (opened() ?? (error() !== undefined || shown().open === true || display().expandTools));
  // The workspace is read as a value so session list changes do not rebuild every row's look.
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
