import { computed, Text, View } from "nsh";
import type { ToolPart } from "../host/messages";
import { approvalOf } from "../harness/approval";
import { Approve, ApprovalBar } from "./approval";
import { material } from "../ui/material";
import { disclosure } from "./disclosure";
import { running } from "./fold";
import { Counts, countsOf } from "./file-changes";
import { fileActions, FileButtons } from "./file-actions";
import { Row } from "./row";
import { ToolScope, workspaceIn } from "./scope";
import { look } from "./tool-views";

/** What a call's state says beside its title; a call that went through says nothing. */
const stateText: Partial<Record<ToolPart["state"], string>> = {
  "input-streaming": "Running…",
  "input-available": "Running…",
  "approval-requested": "Needs approval",
  "approval-responded": "Running…",
  "output-error": "Failed",
  "output-denied": "Denied",
};
function stateOf(part: ToolPart) {
  if (part.state === "output-denied" || (part.state === "approval-responded" && !part.approval.approved)) {
    return approvalOf(part.approval.descriptor).cancel ? "Canceled" : "Denied";
  }
  return stateText[part.state];
}

/** The turn holding a call, by its prompt's id (else the reply's), which the changes panel shows. */
function turnOf(scope: ReturnType<typeof ToolScope>, toolCallId: string) {
  const row = scope?.rowMessages?.()[0];
  if (row) return row.id;
  const messages = scope?.host.chat(scope.session).messages ?? [];
  const at = messages.findLastIndex((message) => message.parts.some((part) => "toolCallId" in part && part.toolCallId === toolCallId));
  return at < 0 ? undefined : (messages.slice(0, at).findLast((message) => message.role === "user") ?? messages[at]).id;
}

/** A tool server's error without the protocol's wrapping: "MCP error -32000: Connection closed" reads "Connection closed". */
const tidy = (text: string | undefined) => text?.replace(/^MCP error -?\d+:\s*/, "");

export function ToolRow(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  const error = () => (props.part.state === "output-error" ? tidy(props.part.errorText) : undefined);
  const denial = () => (props.part.state === "output-denied" ? props.part.approval.reason : undefined);
  const approval = () => (props.part.state === "approval-requested" ? props.part.approval : undefined);
  // Kept by call id, so it survives the list reusing this row for another turn.
  const choices = disclosure(scope);
  const open = () => approval() !== undefined || (choices.opened(props.part.toolCallId) ?? (error() !== undefined || shown().open === true));
  // The workspace is read as a value so session list changes do not rebuild every row's look.
  const workspace = computed(() => workspaceIn(scope));
  const shown = computed(() => look(props.part, workspace()));
  const actions = computed(() => fileActions(scope, shown().file, () => turnOf(scope, props.part.toolCallId)));
  const counts = () => {
    const each = shown().file?.changed ? countsOf(props.part) : undefined;
    return each && (each.added || each.removed) ? each : undefined;
  };
  // A call asking for approval sits on a card that reaches into the thread's margin as far as its padding, so its row
  // keeps the place it has without one: answering it takes the card away without moving the row sideways.
  return (
    <View class={approval() ? `-mx-2 gap-2 rounded-(--radius) p-2 ${material("card").class}` : ""}>
      <Row
        icon={shown().icon}
        title={shown().title}
        mono={props.part.type === "tool-bash"}
        status={shown().status ?? stateOf(props.part)}
        failed={props.part.state === "output-error"}
        waiting={props.part.state === "approval-requested"}
        running={running(props.part)}
        trailing={<If when={counts()}>{(each) => <Counts {...each()} />}</If>}
        // An edit's diff ends in its file's actions; View diff only once the edit went through (`fileActions`).
        detail={shown().detail}
        card={shown().card}
        actions={() => <If when={actions()}>{(file) => <FileButtons actions={file()} />}</If>}
        menu={actions()}
        open={open()}
        onToggle={() => choices.choose(props.part.toolCallId, !open())}
      />
      <If when={error()}>{(text) => <Text class="line-clamp-4 pl-6 text-xs text-destructive">{text()}</Text>}</If>
      <If when={denial()}>{(text) => <Text class="line-clamp-4 pl-6 text-xs text-muted-foreground">{text()}</Text>}</If>
      <If when={approval()}>{(request) => (
        <>
          <If when={request().requestReason}>{(reason) => <Text class="pl-6 text-xs text-muted-foreground">{reason()}</Text>}</If>
          <ApprovalBar id={request().id} onApprove={props.onApprove} approval={approvalOf(request().descriptor)} />
        </>
      )}</If>
    </View>
  );
}
