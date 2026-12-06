import { computed, Text, View } from "nsh";
import { TextView } from "nsh/base";
import { MessageImages } from "../composer/attachments";
import type { AgentMessage } from "../host/messages";
import { proseText } from "../settings/preferences";
import type { Approve } from "./approval";
import { type Segment, sameSegments, segments, untaken } from "./segments";
import { textOf } from "./turns";
import { TurnUsage } from "./usage";
import { Work } from "./work";

/** The user's words in a bubble; `note` shows under it while the agent has not taken it in. */
const Bubble = (props: { text: string; note?: string }) => (
  <View class="items-end gap-1">
    <View selectable class={`max-w-[80%] rounded-(--radius-pane) bg-secondary px-4 py-2.5 ${props.note ? "opacity-60" : ""}`}>
      <Text class={`${proseText()} text-secondary-foreground`}>{props.text}</Text>
    </View>
    <If when={props.note}>{(note) => <Text class="px-1 text-xs text-muted-foreground">{note()}</Text>}</If>
  </View>
);

/** Steers the agent has not taken in; when not `live` they were never delivered. */
export function PendingSteers(props: { messages: AgentMessage[]; live: boolean }) {
  return (
    <Each of={props.messages.flatMap(untaken)} key={(steer) => steer.key}>
      {(steer) => <Bubble text={steer().text} note={props.live ? "Waiting for the agent's next step" : "Not delivered"} />}
    </Each>
  );
}

function SegmentView(props: { segment: Segment; onApprove: Approve; onLink?: (url: string) => void }) {
  const steps = () => (props.segment.kind === "work" ? props.segment.steps : undefined);
  const steer = () => (props.segment.kind === "steer" ? props.segment.text : undefined);
  return (
    <If when={steps()} else={<If when={steer()} else={<Words segment={props.segment} onLink={props.onLink} />}>{(text) => <View class="py-2"><Bubble text={text()} /></View>}</If>}>
      {(each) => <Work steps={each()} onApprove={props.onApprove} />}
    </If>
  );
}

export function Message(props: { message: AgentMessage; onApprove: Approve; modelName?: (id: string) => string; onLink?: (url: string) => void }) {
  // Reuses the previous segments while their parts are unchanged.
  const parts = computed<Segment[]>((before) => segments(props.message.parts, undefined, before), { equals: sameSegments });
  return (
    <If
      when={props.message.role === "user"}
      else={
        <View selectable class="gap-2">
          <Each of={parts()} key={(segment) => segment.key}>
            {(segment) => <SegmentView segment={segment()} onApprove={props.onApprove} onLink={props.onLink} />}
          </Each>
          <TurnUsage metadata={props.message.metadata} modelName={props.modelName} />
        </View>
      }
    >
      <View class="gap-2">
        <MessageImages message={props.message} />
        <If when={textOf(props.message)}>{(text) => <Bubble text={text()} />}</If>
      </View>
    </If>
  );
}

const prose = () => ({
  root: `gap-2.5 ${proseText()} text-foreground`,
  heading: "mt-2.5 font-semibold leading-snug first:mt-0",
  heading1: "text-xl",
  heading2: "text-lg",
  heading3: "text-base",
  heading4: "text-sm",
  heading5: "text-sm",
  heading6: "text-sm text-muted-foreground",
  list: "gap-1",
  listItem: "gap-1",
  listItemContent: "gap-1",
  listMarker: "text-muted-foreground tabular-nums",
  blockquote: "gap-2 border-l-2 border-input pl-3 text-muted-foreground",
  code: "rounded-sm bg-muted px-1 py-px font-mono text-[0.857em]",
  codeBlock: "overflow-hidden rounded-(--radius) border border-line bg-card",
  codeBlockHeader: "gap-0.5 p-1",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
  link: "text-info no-underline",
  table: "gap-1",
  tableGrid: "overflow-hidden rounded-(--radius-control) border-line",
  tableRow: "border-line",
  tableCell: "border-line px-3 py-1.5",
  tableHeaderCell: "bg-muted font-semibold",
  rule: "my-2 border-line",
  footnotes: "mt-2 border-t border-line pt-3 text-xs text-muted-foreground",
});

const Words = (props: { segment: Segment; onLink?: (url: string) => void }) => (
  <TextView
    onLinkPress={({ url }) => props.onLink?.(url)}
    markdown={props.segment.kind === "text" ? props.segment.text : ""}
    options={{ streaming: props.segment.kind === "text" && props.segment.streaming }}
    classes={prose()}
    codeBlockActions={[{ id: "copy" }]}
  />
);
