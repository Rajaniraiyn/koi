import { computed, Text, View } from "nsh";
import type { ToolPart } from "../host/messages";
import { approvalOf } from "../harness/approval";
import { AnswerBelow } from "./answer-below";
import { Approve, ApprovalBar } from "./approval";
import { material } from "../ui/material";
import { disclosure } from "./disclosure";
import { running } from "./fold";
import { Counts, countsOf } from "./file-changes";
import { fileActions, opensPanels } from "./file-actions";
import { openPanel } from "../panels";
import { Row, titleInset } from "./row";
import { ToolScope, useOutputLease, workspaceIn } from "./scope";
import { type Look, look } from "./tool-views";

/** What a call's state says beside its title: only what is not as expected. A call that went through says nothing, and
 * one that runs spins (`Row`'s mark) and says nothing either. */
const stateText: Partial<Record<ToolPart["state"], string>> = {
  "approval-requested": "Needs approval",
  "output-error": "Failed",
  "output-denied": "Denied",
};
function stateOf(part: ToolPart) {
  if (part.state === "output-denied" || (part.state === "approval-responded" && !part.approval.approved)) {
    return approvalOf(part.approval.descriptor).cancel ? "Canceled" : "Denied";
  }
  return stateText[part.state];
}

/** A call's look, worked out once per call and workspace: a published call never changes, so a row asks and is not a computed of its own. */
const looks = new WeakMap<ToolPart, { workspace?: string; shown: Look }>();
function lookOf(part: ToolPart, workspace?: string): Look {
  const known = looks.get(part);
  if (known && known.workspace === workspace) return known.shown;
  const shown = look(part, workspace);
  looks.set(part, { workspace, shown });
  return shown;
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
  const open = () => approval() !== undefined || (choices.opened(props.part.toolCallId) ?? shown().open === true);
  // The workspace is the conversation's one value (`scope.workspace`), so a session list change does not rebuild every row's look.
  const shown = () => lookOf(props.part, workspaceIn(scope));
  const actions = () => fileActions(scope, shown().file, () => turnOf(scope, props.part.toolCallId));
  // The live output of a running call streams to a mirror while its row is open: the detail stays built after a close, so the
  // lease is the row's. A closed row shows the call's record and its preview, which come with the page.
  // Read through computeds that equality cuts: the call and its row are new objects as the reply streams, and a lease that let go
  // and took hold again with each would ask the host to resume the chat again and again.
  const call = computed(() => props.part.toolCallId);
  const following = computed(() => open());
  if (scope) useOutputLease(() => scope.host, () => scope.session, call, following);
  // Its file's path opens the file in the panels, where there are any (not a terminal; a phone's panels page).
  const link = () => {
    const [file, subject] = [shown().file, shown().subject];
    if (!scope || !file || !subject || !opensPanels(scope)) return undefined;
    return { text: subject, label: `Open ${subject} in panel`, onPress: () => openPanel(scope.host, scope.session, { kind: "file", path: file.path }) };
  };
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
        tone={props.part.state === "output-error" ? "danger" : props.part.state === "approval-requested" ? "warn" : "muted"}
        running={running(props.part)}
        trailing={<If when={counts()}>{(each) => <Counts {...each()} />}</If>}
        // A failed call changed nothing: what it tried has no place beside its error, which shows under it.
        detail={error() === undefined && shown().detail ? () => shown().detail : undefined}
        link={link()}
        menu={actions()}
        open={open()}
        onToggle={() => choices.choose(props.part.toolCallId, !open())}
      />
      <If when={error()}>{(text) => <Text style={titleInset()} class="line-clamp-4 text-xs text-destructive">{text()}</Text>}</If>
      <If when={denial()}>{(text) => <Text style={titleInset()} class="line-clamp-4 text-xs text-muted-foreground">{text()}</Text>}</If>
      <If when={approval()}>{(request) => (
        <>
          <If when={request().requestReason}>{(reason) => <Text style={titleInset()} class="text-xs text-muted-foreground">{reason()}</Text>}</If>
          <If when={scope?.answersBelow} else={<ApprovalBar id={request().id} onApprove={props.onApprove} approval={approvalOf(request().descriptor)} />}>
            <AnswerBelow what="Approval" />
          </If>
        </>
      )}</If>
    </View>
  );
}
