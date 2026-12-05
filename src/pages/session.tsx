// One session: its messages, as the AI SDK's UI parts, and the composer, which
// floats over the conversation: it scrolls on under the composer, fading into a
// blur (src/ui/progressive-blur.tsx), in a column a step wider than the
// composer's so it shows past its sides. In a terminal the composer sits below
// it. The list keeps to its end as a reply streams in, and sending scrolls
// there; scrolled up, it stays put.
import { effect, type InputRef, keymap, List, type ListRef, reduceMotion, signal, Text, untracked, View } from "nsh";
import { Button, NavPage, TextView } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowDown } from "nsh-icon-lucide";
import { attachmentsOf, setAttachments, takeAttachments } from "../attachments";
import { MessageImages } from "../components/attachments";
import { Composer } from "../components/composer";
import { modelCatalog } from "../components/model-picker";
import { type Segment, segments, Work, Working } from "../components/work";
import { draftOf, setDraft } from "../drafts";
import { type Agent, type Host, permissionModesOf, type SessionInfo } from "../host";
import type { AgentMessage } from "../host/messages";
import { sidebar } from "../nav";
import { Header } from "../ui/header";
import { blurs, floats, ProgressiveBlur } from "../ui/progressive-blur";
import { iconSize, small } from "../ui/scale";

type Approve = import("../components/tool").Approve;

/** A session's page on phones. */
export function Session(props: { host: Host; id: string }) {
  const title = () => props.host.sessions().find((session) => session.id === props.id)?.title ?? "Session";
  return (
    <NavPage title={title()} header={<Header title={title()} onBack={() => sidebar.pop()} />}>
      <Conversation host={props.host} id={props.id} />
    </NavPage>
  );
}

/** A prompt and what the agent did with it: the list's row. */
type Turn = { key: string; messages: AgentMessage[] };

/** Messages as turns: each user message starts one. */
export function turnsOf(messages: AgentMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    const last = turns.at(-1);
    if (last && message.role !== "user") last.messages.push(message);
    else turns.push({ key: message.id, messages: [message] });
  }
  return turns;
}

const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n").trim();

/** Room above the first turn, under the last, and between turns (the spacing scale's 24, 16 and 32). */
const top = 24;
const bottom = 16;
const between = 32;
/** How far the blur behind the floating composer reaches above it (its `-top-12`, 48): the end rests clear of it. */
const reach = 48;
/** Within this of the end the list keeps to it as the reply grows; further up it stays put. */
const follow = 48;

/** A session's messages and composer: a phone's page, the desktop's main pane. */
export function Conversation(props: { host: Host; id: string }) {
  const chat = () => props.host.chat(props.id);
  const info = () => props.host.sessions().find((session) => session.id === props.id);
  /** The composer's permission picker: the session's agent's modes, once the session is listed. */
  const permissionOf = (session: SessionInfo | undefined) =>
    session && { modes: permissionModesOf(session.agent), value: session.permissionMode, onChange: (mode: string) => props.host.setPermissionMode(props.id, mode) };
  const busy = () => chat().status === "submitted" || chat().status === "streaming";
  const draft = () => draftOf(props.host, props.id);
  const started = () => chat().messages.length > 0;
  const turns = () => turnsOf(chat().messages);
  /** Every agent's models. A started session keeps its agent. */
  const catalog = modelCatalog(() => props.host);
  const choose = async (agent: Agent, model: string) => {
    await props.host.setAgent(props.id, agent);
    await props.host.setModel(props.id, model);
  };

  // Scrolling: whether the list is more than a view from its end, which the pill then offers the way back to.
  let list: ListRef | undefined;
  let input: InputRef | undefined;
  const away = signal(false);
  /** The composer floats over the conversation, which scrolls under it: once started, but in a terminal. */
  const floating = () => started() && floats;
  /** The floating composer's height, with its blur's reach: the room kept under the last turn so it rests clear of both. */
  const dock = signal(0);
  const under = () => (floating() ? dock() + reach : 0);
  const toEnd = () => list?.scrollToEnd({ animated: !reduceMotion() });

  // How long the agent has been at it, ticking each second while it works: from when the host started the turn (its
  // prompt's `createdAt`), so every device, whenever it opened the session, counts the same.
  const seen = signal(Date.now());
  const now = signal(Date.now());
  const turnStart = () => chat().messages.findLast((message) => message.role === "user")?.metadata?.createdAt ?? seen();
  effect(() => {
    if (!busy()) return;
    seen.set(Date.now());
    // Each tick lands on a whole second of the turn, so two devices turn over together.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => untracked(() => (now.set(Date.now()), (timer = setTimeout(tick, 1000 - ((Date.now() - turnStart()) % 1000)))));
    tick();
    return () => clearTimeout(timer);
  });

  // The prompts sent before, newest last: up in an empty composer recalls them, as a shell's history.
  const history = () => chat().messages.flatMap((message) => (message.role === "user" ? [textOf(message)] : []));
  const recalled = signal<number | null>(null);
  const focused = signal(false);
  const recall = (step: -1 | 1) => {
    const list = history();
    const at = (recalled() ?? list.length) + step;
    if (at < 0) return;
    if (at >= list.length) {
      recalled.set(null);
      setDraft(props.host, props.id, "");
      return;
    }
    recalled.set(at);
    setDraft(props.host, props.id, list[at]);
  };
  /** Whether the arrows walk the history: the composer is empty, or shows a prompt they recalled. */
  const shownRecall = () => {
    const at = recalled();
    return at === null ? undefined : history()[at];
  };
  const walking = () => !draft() || draft() === shownRecall();
  effect(() => {
    if (!focused()) return;
    const unbind: (() => void)[] = [];
    if (busy()) unbind.push(keymap.bind("escape", () => props.host.stop(props.id), { when: "always" }));
    if (walking()) unbind.push(keymap.bind({ up: () => recall(-1), down: () => recall(1) }, { when: "always" }));
    return () => unbind.forEach((off) => off());
  });
  keymap.bind("mod+l", () => input?.focus(), { when: "always" });

  const send = () => {
    const text = draft().trim();
    // Images go with a new turn: while the agent works they wait for the next.
    const images = busy() ? [] : attachmentsOf(props.host, props.id);
    if (!text && !images.length) return;
    // A prompt sent while the agent works steers its turn: it waits at the end until the agent takes it in.
    recalled.set(null);
    props.host.send(props.id, text, images.length ? takeAttachments(props.host, props.id) : undefined);
    setDraft(props.host, props.id, "");
    toEnd();
  };
  const approve: Approve = (approvalId, approved) => props.host.approve(props.id, approvalId, approved);
  const folder = () => info()?.workspace.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return (
    <View class="flex-1">
      <If when={started()}>
        <List
          ref={(node) => (list = node)}
          each={turns()}
          keyExtractor={(turn) => turn.key}
          initialScrollAtEnd
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: follow, animated: !reduceMotion() }}
          estimatedItemSize={240}
          onScroll={({ offset, contentSize, size }) => away.set(contentSize.height - offset.y - size.height > size.height)}
          scrollEventThrottle={50}
          contentStyle={{ paddingTop: top, paddingBottom: bottom + under(), gap: between }}
          scrollbarInset={{ bottom: under() }}
          testID="conversation"
          class="flex-1"
        >
          {(turn, index) => (
            <View class="w-full max-w-(--thread-width) gap-6 self-center px-4">
              <Each of={turn().messages} key={(message) => message.id}>
                {(message) => <Message message={message()} onApprove={approve} />}
              </Each>
              <If when={busy() && index() === turns().length - 1}>
                <Working seconds={Math.max(0, Math.floor((now() - turnStart()) / 1000))} waiting={info()?.waiting} />
              </If>
              <Each of={turn().messages.flatMap(untaken)} key="index">
                {(text) => <Bubble text={text()} note={busy() && index() === turns().length - 1 ? "Queued for the agent's next step" : "Not delivered"} />}
              </Each>
            </View>
          )}
        </List>
      </If>
      <View
        onLayout={({ bounds }) => dock.set(bounds.size.height)}
        style={{ pointerEvents: "box-none" }}
        class={`pb-[env(safe-area-inset-bottom)] ${floating() ? "absolute inset-x-0 bottom-0" : started() ? "" : "flex-1 justify-center"}`}
      >
        {/* Behind the composer, reaching a little above it: what scrolls under blurs more the lower it goes. */}
        <If when={floating()}>
          <ProgressiveBlur class="absolute inset-x-0 -top-12 bottom-0" />
        </If>
        <If when={started() && away()}>
          <View class="absolute inset-x-0 bottom-full items-center pb-2" style={{ pointerEvents: "box-none" }}>
            <Button
              accessibilityLabel="Scroll to end"
              onPress={toEnd}
              class={`${small} flex-row items-center gap-1.5 rounded-full border border-border bg-popover px-3 shadow-sm hover:bg-accent active:bg-selected`}
            >
              <Icon icon={ArrowDown} size={iconSize.small} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground">Scroll to end</Text>
            </Button>
          </View>
        </If>
        {/* Where nothing blurs, a hairline marks where the conversation goes under the composer. */}
        <If when={floating() && !blurs}>
          <View class="h-px bg-line" />
        </If>
        <View class={`w-full max-w-(--content-width) gap-2 self-center px-4 pb-4 ${floating() && !blurs ? "pt-2" : ""}`}>
          <If when={!started()}>
            <View class="gap-1.5 pb-4">
              <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
              <If when={folder()}>{(name) => <Text class="text-center text-sm text-muted-foreground">in {name()}</Text>}</If>
            </View>
          </If>
          <If when={chat().error}>{(error) => <Text class="px-1 text-sm text-destructive">{error().message}</Text>}</If>
          <Composer
            draft={draft()}
            onDraft={(text) => {
              if (text !== shownRecall()) recalled.set(null);
              setDraft(props.host, props.id, text);
            }}
            onSend={send}
            onStop={() => props.host.stop(props.id)}
            busy={busy()}
            model={{ catalog: catalog(), agent: info()?.agent ?? "claude-code", model: info()?.model, lockedAgent: started() ? info()?.agent : undefined, onChange: choose }}
            permission={permissionOf(info())}
            docked={started()}
            inputRef={(node) => (input = node)}
            onFocusChange={focused.set}
            attachments={{ images: attachmentsOf(props.host, props.id), onChange: (images) => setAttachments(props.host, props.id, images) }}
          />
        </View>
      </View>
    </View>
  );
}

/** One message: the user's words in a bubble at the right; the agent's in full width, its work as muted lines among them. */
export function Message(props: { message: AgentMessage; onApprove: Approve }) {
  return (
    <If
      when={props.message.role === "user"}
      else={
        <View selectable class="gap-2">
          <Each of={segments(props.message.parts)} key="index">
            {(segment) => (
              <If when={stepsOf(segment())} else={<If when={steerOf(segment())} else={<Words segment={segment()} />}>{(text) => <View class="py-2"><Bubble text={text()} /></View>}</If>}>
                {(steps) => <Work steps={steps()} onApprove={props.onApprove} />}
              </If>
            )}
          </Each>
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

/** The user's words: a bubble at the right, as a prompt or as a steer sent while the agent worked, with a `note` under it while the agent has not taken it in. */
const Bubble = (props: { text: string; note?: string }) => (
  <View class="items-end gap-1">
    <View selectable class={`max-w-[80%] rounded-2xl bg-secondary px-4 py-2.5 ${props.note ? "opacity-60" : ""}`}>
      <Text class="text-sm leading-relaxed text-secondary-foreground">{props.text}</Text>
    </View>
    <If when={props.note}>{(note) => <Text class="px-1 text-xs text-muted-foreground">{note()}</Text>}</If>
  </View>
);

/** The steers sent in a reply that the agent has not taken in (`data-steer` parts no `steering-message` answers). */
export function untaken(message: AgentMessage) {
  const taken = new Set(message.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
  return message.parts.flatMap((part) => (part.type === "data-steer" && !taken.has(part.id ?? "") ? [part.data.text] : []));
}

const stepsOf = (segment: Segment) => (segment.kind === "work" ? segment.steps : null);
const steerOf = (segment: Segment) => (segment.kind === "steer" ? segment.text : null);

/** Markdown in T3 Code's reading size: body at 14pt, code in quiet bordered boxes. */
const prose = {
  root: "text-sm leading-relaxed text-foreground",
  heading1: "text-xl font-semibold",
  heading2: "text-lg font-semibold",
  heading3: "text-base font-semibold",
  code: "rounded-sm bg-muted px-1 font-mono text-xs",
  codeBlock: "overflow-hidden rounded-lg border border-border bg-card",
  codeBlockCode: "font-mono text-xs leading-normal",
};

/** A message's words, as Markdown, streaming while the agent writes. */
const Words = (props: { segment: Segment }) => (
  <TextView
    markdown={props.segment.kind === "text" ? props.segment.text : ""}
    options={{ streaming: props.segment.kind === "text" && props.segment.streaming }}
    classes={prose}
    codeBlockActions={[{ id: "copy" }]}
  />
);
