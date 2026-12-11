import { computed, signal, Text, View } from "nsh";
import { Button as Pressable, TextView } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import type { FileUIPart } from "ai";
import { ImageViewer, MessageAttachments, type Opened } from "../composer/attachments";
import type { AgentMessage } from "../host/messages";
import { type } from "../ui/type";
import { small, slopFor } from "../ui/scale";
import { focusRing, hover, press } from "../ui/states";
import { messageOf } from "../lib/errors";
import { interruptLabel } from "./interrupt";
import { proseText } from "../theme/preferences";
import { untaken, type Words as SegmentWords } from "./segments";
import { textOf } from "./turns";
import { replyImage } from "./reply-image";
import { cardName, chipName, sessionExtensions, withCards } from "../lib/session-link";
import { SessionCard, SessionChip } from "./session-link";
import type { OnLink } from "../app/links";

/**
 * The user's words in a bubble, under their `files`; `note` shows under it while the agent has not taken it in, with its
 * `action` after it. Files alone make no empty bubble.
 */
export const Bubble = (props: { text: string; files?: readonly FileUIPart[]; note?: string; action?: JSX.Element }) => (
  <View class="items-end gap-1">
    <If when={props.files?.length}>
      <View class={`self-stretch pb-1 ${props.note ? "opacity-60" : ""}`}>
        <MessageAttachments files={props.files ?? []} />
      </View>
    </If>
    <If when={props.text}>
      <View selectable class={`max-w-[80%] rounded-(--radius-pane) bg-secondary px-4 py-2.5 ${props.note ? "opacity-60" : ""}`}>
        <Text class={`${proseText()} text-secondary-foreground`}>{props.text}</Text>
      </View>
    </If>
    <If when={props.note}>
      {(note) => (
        <View class="flex-row flex-wrap items-center justify-end gap-x-2">
          <Text class="px-1 text-xs text-muted-foreground">{note()}</Text>
          {props.action}
        </View>
      )}
    </If>
  </View>
);

/**
 * Steers the agent has not taken in; when not `live` they were never delivered. While live, and where the harness can be
 * interrupted (`onInterrupt`), each offers to interrupt the agent and send it now instead of at its next step; the
 * button holds from its press until the host answers (or the steer is gone), so a second press cannot land.
 */
export function PendingSteers(props: { messages: AgentMessage[]; live: boolean; onInterrupt?: (steer: string) => Promise<void>; onError?: (message: string) => void }) {
  const sending = signal<string[]>([]);
  const interrupt = (steer: string) => {
    if (!props.onInterrupt || sending().includes(steer)) return;
    sending.update((all) => [...all, steer]);
    props.onInterrupt(steer).catch((error: unknown) => props.onError?.(messageOf(error))).finally(() => sending.update((all) => all.filter((each) => each !== steer)));
  };
  return (
    <Each of={props.messages.flatMap(untaken)} key={(steer) => steer.key}>
      {(steer) => (
        <Bubble
          text={steer().text}
          files={steer().files}
          note={props.live ? "Waiting for the agent's next step" : "Not delivered"}
          action={props.live && props.onInterrupt ? (
            <Pressable
              onPress={() => interrupt(steer().key)}
              disabled={sending().includes(steer().key)}
              accessibilityLabel="Interrupt the agent and send this now"
              hitSlop={slopFor("control-sm") || undefined}
              class={`${small} flex-row items-center rounded-(--radius-control) px-2 ${press.give} ${hover("hover:bg-hover")} ${press.fill()} ${focusRing} disabled:opacity-40`}
            >
              <Text class="text-xs font-medium text-foreground">{interruptLabel}</Text>
            </Pressable>
          ) : undefined}
        />
      )}
    </Each>
  );
}

/** A prompt: its images and words. A reply is drawn by its turn (`turn.tsx`). */
export function Prompt(props: { message: AgentMessage }) {
  const files = () => props.message.parts.filter((part) => part.type === "file");
  return (
    <View class="gap-2">
      <MessageAttachments files={files()} />
      <If when={textOf(props.message)}>{(text) => <Bubble text={text()} />}</If>
    </View>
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

/**
 * A reply's words. A `koi://session` link alone on its line is a card, one in the text a chip; a Markdown link to one
 * stays a link, opened the same way (`onLink`). While they stream, a caret marks where the next words land; an image in
 * them opens full screen.
 */
export function Words(props: { words: Pick<SegmentWords, "text" | "streaming">; onLink?: OnLink }) {
  const opened = signal<Opened>();
  // Read as a boolean: the caret is made as streaming starts and stays the same view while words arrive.
  const streaming = computed(() => props.words.streaming);
  const document = computed(() =>
    withCards(TextView.parse(props.words.text, { streaming: props.words.streaming }, sessionExtensions), props.words.streaming),
  );
  return (
    <>
      <TextView
        selectable
        onLinkPress={({ url, modifiers }) => props.onLink?.(url, modifiers)}
        onImagePress={({ image }) => opened.set({ url: image.src, name: image.alt || "Image" })}
        document={document()}
        streamingCaret={streaming() ? <View class="ml-0.5 h-4 w-1.5 rounded-xs bg-muted-foreground" /> : undefined}
        renderCustom={(node) => {
          const text = node.text ?? "";
          if (node.name === chipName) return <SessionChip url={text} onLink={props.onLink} />;
          if (node.name === cardName) return <SessionCard url={node.attributes?.url ?? ""} onLink={props.onLink} />;
          return <Text>{text}</Text>;
        }}
        classes={prose()}
        codeBlockActions={[{ id: "copy" }]}
      />
      {/* Made only while open: a session holds many replies. */}
      <If when={opened()}>{(image) => <ImageViewer image={image()} onClose={() => opened.set(undefined)} />}</If>
    </>
  );
}
