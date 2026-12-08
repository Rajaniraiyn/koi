import { Text, View } from "nsh";
import { TextView } from "nsh/base";
import { MessageAttachments } from "../composer/attachments";
import type { AgentMessage } from "../host/messages";
import { type } from "../ui/type";
import { proseText } from "../theme/preferences";
import { untaken, type Words as SegmentWords } from "./segments";
import { textOf } from "./turns";

/** The user's words in a bubble; `note` shows under it while the agent has not taken it in. */
export const Bubble = (props: { text: string; note?: string }) => (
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

/** A prompt: its images and words. A reply is drawn by its turn (`turn.tsx`). */
export function Prompt(props: { message: AgentMessage }) {
  return (
    <View class="gap-2">
      <MessageAttachments message={props.message} />
      <If when={textOf(props.message)}>{(text) => <Bubble text={text()} />}</If>
    </View>
  );
}

/** An image in a reply: at most the text's width (the TextView's own cap) and a fixed height, fitted whole, so a huge
 * one cannot take over the thread or move it far as it loads. */
export const replyImage = "max-h-96 object-contain";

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
  code: `rounded-sm bg-muted px-1 py-px font-mono ${type.code}`,
  codeBlock: "overflow-hidden rounded-(--radius) border-(length:--hairline) border-line bg-card",
  codeBlockHeader: "gap-0.5 p-1",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
  link: "text-info no-underline",
  image: replyImage,
  table: "gap-1",
  tableGrid: "overflow-hidden rounded-(--radius-control) border-line",
  tableRow: "border-line",
  tableCell: "border-line px-3 py-1.5",
  tableHeaderCell: "bg-muted font-semibold",
  rule: "my-2 border-line",
  footnotes: "mt-2 border-t-(length:--hairline) border-line pt-3 text-xs text-muted-foreground",
});

export const Words = (props: { words: Pick<SegmentWords, "text" | "streaming">; onLink?: (url: string) => void }) => (
  <TextView
    selectable
    onLinkPress={({ url }) => props.onLink?.(url)}
    markdown={props.words.text}
    options={{ streaming: props.words.streaming }}
    classes={prose()}
    codeBlockActions={[{ id: "copy" }]}
  />
);
