import { computed, signal, Text, token, View } from "nsh";
import { Button as Pressable, TextView } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import type { FileUIPart } from "ai";
import { ImageViewer, MessageAttachments, type Opened } from "../composer/attachments";
import type { AgentMessage } from "../host/messages";
import { type } from "../ui/type";
import { iconSize, small, slopFor } from "../ui/scale";
import { focusRing, hover, press } from "../ui/states";
import { messageOf } from "../lib/errors";
import { interruptLabel } from "./interrupt";
import { proseLine, proseText } from "../theme/preferences";
import { Button } from "../ui/button";
import { glide } from "../ui/motion";
import { toward } from "../ui/gradient";
import { chevronDown, chevronUp } from "../ui/icon";
import { Icon } from "../ui/glyph";
import { direct } from "../lib/input";
import { disclosure } from "./disclosure";
import { Sender } from "./sender";
import { ToolScope } from "./scope";
import { clipInside } from "../upstream/clip-leak";
import { untaken, type Words as SegmentWords } from "./segments";
import { textOf } from "./turns";
import { replyImage } from "./reply-image";
import { cardName, chipName, sessionExtensions, withCards } from "../lib/session-link";
import { SessionCard, SessionChip } from "./session-link";
import type { OnLink } from "../app/links";

/** A bubble taller than this many lines of prose shows folded to this many (`foldedHeight`). */
const foldLines = 10;
/** Lines past `foldLines` a bubble may run before it folds: folding a message to save a line or two hides more than it saves. */
const foldSlack = 1.5;
/** Lines of the fade over a folded bubble's last. */
const fadeLines = 3;
/** The bubble's padding above and below its words, in points. */
const padY = 10;

/** The height of a folded bubble, and the tallest one that stays whole, in points of the prose size Appearance sets. */
const foldedHeight = () => foldLines * proseLine();
const wholeHeight = () => (foldLines + foldSlack) * proseLine();

/**
 * What covers a folded bubble: its fill fading in over the last lines, with "Show more" at the bottom. A pointer gets
 * the fade as the button, so the words above it stay selectable; a finger or pen gets the whole bubble.
 */
function Unfold(props: { onOpen: () => void }) {
  const fade = () => fadeLines * proseLine() + padY;
  return (
    <Pressable
      onPress={props.onOpen}
      accessibilityLabel="Show more of this message"
      accessibilityState={{ expanded: false }}
      class={`group absolute inset-x-0 bottom-0 justify-end ${direct() ? "top-0" : ""} ${focusRing}`}
      style={direct() ? undefined : { height: fade() }}
    >
      <View class="items-center justify-end pb-1.5" style={{ height: fade(), backgroundImage: toward("bottom", String(token("secondary")), 0, 1, 0, 80) }}>
        <View class="flex-row items-center gap-1">
          <Text class={`text-xs font-medium text-muted-foreground ${hover("group-hover:text-foreground")}`}>Show more</Text>
          <Icon icon={chevronDown} size={iconSize.inline} class="text-muted-foreground" />
        </View>
      </View>
    </Pressable>
  );
}

/**
 * The user's words in a bubble, under their `files`; `note` shows under it while the agent has not taken it in, with its
 * `action` after it. Files alone make no empty bubble. With `onOpenChange` a bubble taller than `foldLines` (measured, so
 * wrapping and the window's width count) is folded to that height under a fade into its fill, until `open`: a pointer
 * has the fade's "Show more" and, once open, "Show less"; a finger or pen presses anywhere on the folded bubble. The
 * text stays whole under the fold, so selecting and copying get all of it.
 */
export const Bubble = (props: {
  text: string;
  files?: readonly FileUIPart[];
  note?: string;
  action?: JSX.Element;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) => {
  // The words' own height, whatever the bubble shows of it. Until measured the bubble holds to the tallest whole one,
  // so a short message never shows a frame of folding and a long one only gives up its last lines.
  const natural = signal(0);
  const folds = () => props.onOpenChange !== undefined && natural() > wholeHeight();
  const folded = () => folds() && !props.open;
  const clip = () => {
    if (props.onOpenChange === undefined || props.open) return undefined;
    if (natural() === 0) return wholeHeight() + 2 * padY;
    return folds() ? foldedHeight() + 2 * padY : undefined;
  };
  const change = (open: boolean) => glide(() => props.onOpenChange?.(open));
  return (
    <View class="items-end gap-1">
      <If when={props.files?.length}>
        <View class={`self-stretch pb-1 ${props.note ? "opacity-60" : ""}`}>
          <MessageAttachments files={props.files ?? []} />
        </View>
      </If>
      <If when={props.text}>
        <View selectable class={`relative max-w-[80%] overflow-hidden rounded-(--radius-pane) bg-secondary ${props.note ? "opacity-60" : ""}`} style={{ maxHeight: clip() }}>
          <View class="shrink-0 overflow-hidden px-4" style={{ paddingVertical: padY, maxHeight: clipInside(clip(), padY) }}>
            <View onLayout={({ bounds }) => natural.set(bounds.size.height)}>
              <Text class={`${proseText()} text-secondary-foreground`}>{props.text}</Text>
            </View>
          </View>
          <If when={folds() && props.open}>
            <View class="items-end px-2 pb-1">
              <Button label="Show less" accessibilityLabel="Show less of this message" variant="ghost" size="chip" icon={chevronUp} onPress={() => change(false)} />
            </View>
          </If>
          <If when={folded()}>
            <Unfold onOpen={() => change(true)} />
          </If>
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
};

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

/** A prompt: its images and words, under who sent it when an agent did (`Sender`). A reply is drawn by its turn (`turn.tsx`). */
export function Prompt(props: { message: AgentMessage }) {
  // Kept by message id in the session's choices, so a long prompt stays open when the list reuses its cell.
  const choices = disclosure(ToolScope());
  const id = () => `prompt:${props.message.id}`;
  const files = () => props.message.parts.filter((part) => part.type === "file");
  return (
    <View class="gap-2">
      <If when={props.message.metadata?.origin}>{(origin) => <Sender origin={origin()} />}</If>
      <MessageAttachments files={files()} />
      <If when={textOf(props.message)}>{(text) => <Bubble text={text()} open={choices.opened(id()) ?? false} onOpenChange={(open) => choices.choose(id(), open)} />}</If>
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
