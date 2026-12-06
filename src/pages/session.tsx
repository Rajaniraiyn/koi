// One session: its messages, as the AI SDK's UI parts, and the composer, which
// floats over the conversation: it scrolls on under the composer, fading into a
// blur (src/ui/progressive-blur.tsx), in a column a step wider than the
// composer's so it shows past its sides. In a terminal the composer sits below
// it. The list keeps to its end as a reply streams in, and sending scrolls
// there; scrolled up, it stays put. On desktops and the web each session opens
// where it was left (at its end, or at the turn being read); phones open at the
// end. Phones keep the composer above the keyboard, and dragging the
// conversation puts the keyboard away (interactively on iOS, as Messages does).
// On desktops and the web a rail of the turns runs down the conversation's left
// (src/components/turn-rail.tsx), following the turn read and jumping to one;
// the subagents at work show over the composer (src/components/subagents.tsx),
// with the turn's to-do list (src/components/todos.tsx) and the prompts queued
// for after it (src/components/queue.tsx). A prompt sent while the agent works
// steers its turn or is queued, as the user's follow-up setting says (Alt+Return
// does the other).
import { effect, keyboardFrame, List, type ListRef, platform, reduceMotion, signal, Text, token, untracked, View } from "nsh";
import { Button, NavPage, TextView } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowDown } from "nsh-icon-lucide";
import { attachmentsOf, type ImageAttachment, setAttachments } from "../attachments";
import { ImageDrop, MessageImages } from "../components/attachments";
import { Composer, ComposerNotice, connectionNotice, type Notice, type SendIntent } from "../components/composer";
import { agentHealth, type ModelCatalog, modelCatalog } from "../components/model-picker";
import { QueueBar } from "../components/queue";
import { SubagentBar } from "../components/subagents";
import { TodoCard } from "../components/todos";
import { ToolScope } from "../components/tool";
import { TurnRail } from "../components/turn-rail";
import { type Segment, segments, TurnUsage, Work, Working } from "../components/work";
import { draftOf, setDraft } from "../drafts";
import { type Agent, agentIds, type Host, permissionModesOf, type SessionInfo } from "../host";
import { type AgentMessage, parentOf } from "../host/messages";
import { followLink } from "../links";
import { followUp, proseText } from "../settings";
import { phone, sidebar } from "../nav";
import { Header } from "../ui/header";
import { focusRing } from "../ui/focus-ring";
import { terminal } from "../ui/glyph";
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

/** A message's own words: not a subagent's, whose steps sit in it marked with their parent tool call. */
const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" && !parentOf(part) ? [part.text] : [])).join("\n\n").trim();

/** A prompt's images as they were sent: its `file` parts' `data:` URLs back as attachments. */
const imagesOf = (message: AgentMessage): ImageAttachment[] =>
  message.parts.flatMap((part) => {
    const data = part.type === "file" ? /^data:([^;,]+);base64,(.*)$/s.exec(part.url) : null;
    return part.type === "file" && data ? [{ mediaType: data[1], data: data[2], name: part.filename }] : [];
  });

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A model's label from the catalog, any agent's; its id when the catalog does not list it. */
export const modelNameIn = (catalog: ModelCatalog | undefined) => (id: string) =>
  agentIds.flatMap((agent) => catalog?.[agent] ?? []).find((model) => model.id === id)?.label ?? id;

/** Room above the first turn, under the last, and between turns (the spacing scale's 24, 16 and 32). */
const top = 24;
const bottom = 16;
const between = 32;
/** How far the blur behind the floating composer reaches above it (its `-top-12`, 48): the end rests clear of it. */
const reach = 48;
/** Within this of the end the list keeps to it as the reply grows; further up it stays put. */
const follow = 48;
/** How dragging the conversation puts the keyboard away: following the finger on iOS, as Messages; at once on Android. */
const keyboardDismissMode = platform.os === "ios" ? "interactive" : platform.os === "android" ? "on-drag" : undefined;

/** Where each session's conversation was left, in memory, by machine and session: its end, or its first row on screen and how far into it. */
type Position = { index: number; offset: number } | "end";
const positions = new Map<string, Position>();
/** Desktops and the web reopen a session where it was left; phones at its end, as chat apps do. */
const keepsPosition = !phone;
/** The turn rail is for a pointer: desktops, tablets and the web, not phones nor a terminal. */
const railed = !phone && !terminal;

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
  const health = agentHealth(() => props.host, catalog);
  const choose = async (agent: Agent, model: string) => {
    await props.host.setAgent(props.id, agent);
    await props.host.setModel(props.id, model);
  };

  // Scrolling: whether the list is more than a view from its end, which the pill then offers the way back to.
  let list: ListRef | undefined;
  const away = signal(false);
  /** The composer floats over the conversation, which scrolls under it: once started, but in a terminal. */
  const floating = () => started() && floats;
  /** The floating composer's height, with its blur's reach: the room kept under the last turn so it rests clear of both. */
  const dock = signal(0);
  const under = () => (floating() ? dock() + reach : 0);
  const toEnd = () => list?.scrollToEnd({ animated: !reduceMotion() });
  const jump = (index: number) => list?.scrollToIndex({ index, animated: !reduceMotion() });

  // Where it was left: kept as it scrolls, and opened there (a turn that still exists; else the end).
  const positionKey = `${props.host.name}\n${props.id}`;
  const left = keepsPosition ? positions.get(positionKey) : undefined;
  const resume = () => (typeof left === "object" && left.index < turns().length ? left : undefined);
  /** The turn being read (the rail's lit tick): the first row on screen, or at the end the last turn. */
  const reading = signal(untracked(() => resume()?.index ?? turns().length - 1));
  // The first row on screen, measured as the list scrolls: where it was left, and the turn the rail lights.
  let measuring = 0;
  const measure = (atEnd: boolean) => {
    if (!keepsPosition && !railed) return;
    const asked = ++measuring;
    if (atEnd && keepsPosition) positions.set(positionKey, "end");
    void list?.measureScrollPosition().then((position) => {
      if (!position || asked !== measuring) return;
      reading.set(atEnd ? untracked(turns).length - 1 : position.index);
      if (keepsPosition && !atEnd) positions.set(positionKey, position);
    });
  };
  /** The software keyboard's height over the window (phones), which the composer stays above. */
  const keyboard = () => keyboardFrame().height;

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

  // The prompts sent before, oldest first: Up in the composer recalls them, as a shell's history.
  const history = () => chat().messages.flatMap((message) => (message.role === "user" ? [textOf(message)] : []));

  // Sending: the prompt leaves the composer only once the host took it. While the machine reconnects it waits; when
  // it fails (offline, refused) the text and images stay, and why shows over the composer.
  const sending = signal(false);
  const sendError = signal<string>();
  effect(() => {
    if (props.host.connection?.() === "connected") untracked(() => sendError.set(undefined));
  });
  const sendPrompt = async (text: string, images: ImageAttachment[], queue = false) => {
    sendError.set(undefined);
    sending.set(true);
    try {
      await (queue ? props.host.queue : props.host.send)(props.id, text, images.length ? images : undefined);
      return true;
    } catch (error) {
      sendError.set(messageOf(error));
      return false;
    } finally {
      sending.set(false);
    }
  };
  const send = async (intent: SendIntent = "send") => {
    const text = draft().trim();
    const queue = busy() && (intent === "send" ? followUp() : intent) === "queue";
    // Images go with a new turn: a steer leaves them for the next, a queued prompt takes them along.
    const images = busy() && !queue ? [] : attachmentsOf(props.host, props.id);
    if ((!text && !images.length) || sending()) return;
    // A steer waits at the end of the turn until the agent takes it in; a queued prompt waits over the composer.
    if (!queue) toEnd();
    if (!(await sendPrompt(text, images, queue))) return;
    if (draft().trim() === text) setDraft(props.host, props.id, "");
    if (images.length) setAttachments(props.host, props.id, attachmentsOf(props.host, props.id).filter((image) => !images.includes(image)));
  };
  /** A failed turn's Retry: its prompt again, as a new turn. */
  const retry = () => {
    const prompt = chat().messages.findLast((message) => message.role === "user");
    if (prompt) void sendPrompt(textOf(prompt), imagesOf(prompt)).then((sent) => sent && toEnd());
  };
  const offline = () => props.host.connection?.() === "offline";
  /** Over the composer: the machine offline, a send that failed, the machine reconnecting, or (before the first prompt) an agent that cannot run. */
  const notice = (): Notice | undefined => {
    const connection = connectionNotice(props.host);
    const failed = sendError();
    if (offline() || !failed) return connection ?? agentNotice();
    return { text: failed, tone: "error" };
  };
  const agentNotice = (): Notice | undefined => {
    const issue = !started() && info() ? health.issues()[info()?.agent ?? "claude-code"] : undefined;
    return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: health.check }] } : undefined;
  };
  const modelName = () => modelNameIn(catalog());
  const approve: Approve = (approvalId, approved) => props.host.approve(props.id, approvalId, approved);
  /** A link pressed in a reply: resolved against the session's workspace (`links.ts`). */
  const followIn = (url: string) => void followLink(props.host, props.id, url);
  const folder = () => info()?.workspace.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const images = () => attachmentsOf(props.host, props.id);
  const setImages = (next: ImageAttachment[]) => setAttachments(props.host, props.id, next);
  return (
    <ImageDrop count={images().length} onAttach={(added) => setImages([...images(), ...added])} class="flex-1">
      <If when={started()}>
        <ToolScope.Provider value={{ host: props.host, session: props.id }}>
        <List
          ref={(node) => {
            list = node;
            const at = resume();
            if (at) node.scrollToIndex({ index: at.index, viewOffset: -at.offset, animated: false });
          }}
          each={turns()}
          keyExtractor={(turn) => turn.key}
          initialScrollAtEnd={!resume()}
          initialScrollIndex={resume()?.index}
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: follow, animated: !reduceMotion() }}
          estimatedItemSize={240}
          onScroll={({ offset, contentSize, size }) => {
            const fromEnd = contentSize.height - offset.y - size.height;
            away.set(fromEnd > size.height);
            measure(fromEnd <= follow);
          }}
          scrollEventThrottle={50}
          keyboardDismissMode={keyboardDismissMode}
          contentStyle={{ paddingTop: top, paddingBottom: bottom + under(), gap: between }}
          scrollbarInset={{ bottom: under() }}
          testID="conversation"
          class="flex-1"
        >
          {(turn, index) => (
            <View class="w-full max-w-(--thread-width) gap-6 self-center px-4">
              <Each of={turn().messages} key={(message) => message.id}>
                {(message) => <Message message={message()} onApprove={approve} modelName={modelName()} onLink={followIn} />}
              </Each>
              <If when={busy() && index() === turns().length - 1}>
                <Working seconds={Math.max(0, Math.floor((now() - turnStart()) / 1000))} waiting={info()?.waiting} />
              </If>
              <If when={!busy() && index() === turns().length - 1 ? chat().error : undefined}>
                {(error) => <FailedTurn message={error().message} onRetry={retry} retrying={sending()} />}
              </If>
              <Each of={turn().messages.flatMap(untaken)} key="index">
                {(text) => <Bubble text={text()} note={busy() && index() === turns().length - 1 ? "Waiting for the agent's next step" : "Not delivered"} />}
              </Each>
            </View>
          )}
        </List>
        </ToolScope.Provider>
      </If>
      {/* Down the conversation's left, clear of the composer's column; at the end of a reply's turn, the last turn is read. */}
      <If when={railed && started()}>
        <View class="absolute top-0 left-0 justify-center" style={{ bottom: under(), pointerEvents: "box-none" }}>
          <TurnRail turns={turns().map((turn) => ({ key: turn.key, text: textOf(turn.messages[0]) }))} current={reading()} onJump={jump} />
        </View>
      </If>
      {/* Over the home indicator; with the keyboard up, over the keyboard (whose height takes the inset's place). */}
      <View
        onLayout={({ bounds }) => dock.set(bounds.size.height)}
        style={{ pointerEvents: "box-none", paddingBottom: keyboard() || undefined }}
        class={`${keyboard() ? "" : "pb-[env(safe-area-inset-bottom)]"} ${floating() ? "absolute inset-x-0 bottom-0" : started() ? "" : "flex-1 justify-center"}`}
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
              // Liquid Glass on iOS 26 and macOS 26; elsewhere the blur, where the platform blurs.
              style={blurs ? { backdropFilter: `blur(${token("blur-bar")}px)`, glassEffect: "regular" } : undefined}
              class={`${small} flex-row items-center gap-1.5 rounded-full border border-border px-3 shadow-sm hover:bg-accent active:bg-selected ${focusRing} ${blurs ? "bg-popover/80" : "bg-popover"}`}
            >
              <Icon icon={ArrowDown} size={iconSize.small} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground">Scroll to end</Text>
            </Button>
          </View>
        </If>
        <View class="w-full max-w-(--content-width) gap-2 self-center px-4 pb-4">
          <If when={!started()}>
            <View class="gap-1.5 pb-4">
              <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
              <If when={folder()}>{(name) => <Text class="text-center text-sm text-muted-foreground">in {name()}</Text>}</If>
            </View>
          </If>
          <SubagentBar host={props.host} session={props.id} />
          <TodoCard host={props.host} session={props.id} />
          <QueueBar host={props.host} session={props.id} busy={busy()} onError={(message) => sendError.set(message)} />
          <If when={notice()}>{(shown) => <ComposerNotice notice={shown()} />}</If>
          <Composer
            draft={draft()}
            onDraft={(text) => setDraft(props.host, props.id, text)}
            onSend={(intent) => void send(intent)}
            onStop={() => void props.host.stop(props.id)}
            busy={busy()}
            disabled={sending() || offline()}
            history={history()}
            model={{ catalog: catalog(), agent: info()?.agent ?? "claude-code", model: info()?.model, lockedAgent: started() ? info()?.agent : undefined, onChange: choose, agentIssues: health.picker() }}
            permission={permissionOf(info())}
            docked={started()}
            attachments={{ images: images(), onChange: setImages }}
            suggestions={{ commands: () => props.host.slashCommands(props.id), files: (query) => props.host.findFiles(info()?.workspace ?? "", query, 30) }}
          />
        </View>
      </View>
    </ImageDrop>
  );
}

/** One message: the user's words in a bubble at the right; the agent's in full width, its work as muted lines among them. */
export function Message(props: { message: AgentMessage; onApprove: Approve; modelName?: (id: string) => string; onLink?: (url: string) => void }) {
  return (
    <If
      when={props.message.role === "user"}
      else={
        <View selectable class="gap-2">
          <Each of={segments(props.message.parts)} key="index">
            {(segment) => (
              <If when={stepsOf(segment())} else={<If when={steerOf(segment())} else={<Words segment={segment()} onLink={props.onLink} />}>{(text) => <View class="py-2"><Bubble text={text()} /></View>}</If>}>
                {(steps) => <Work steps={steps()} onApprove={props.onApprove} />}
              </If>
            )}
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

/** The user's words: a bubble at the right, as a prompt or as a steer sent while the agent worked, with a `note` under it while the agent has not taken it in. */
const Bubble = (props: { text: string; note?: string }) => (
  <View class="items-end gap-1">
    <View selectable class={`max-w-[80%] rounded-(--radius-pane) bg-secondary px-4 py-2.5 ${props.note ? "opacity-60" : ""}`}>
      <Text class={`${proseText()} text-secondary-foreground`}>{props.text}</Text>
    </View>
    <If when={props.note}>{(note) => <Text class="px-1 text-xs text-muted-foreground">{note()}</Text>}</If>
  </View>
);

/** A turn that ended in an error: what the agent said, and Retry, which sends its prompt again. */
function FailedTurn(props: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" class="flex-row items-start gap-3 rounded-(--radius) border border-border bg-down-tint px-3 py-2">
      <Text class="min-w-0 flex-1 py-1 text-sm text-destructive">{props.message}</Text>
      <Button
        accessibilityLabel="Retry"
        disabled={props.retrying}
        onPress={props.onRetry}
        class={`${small} items-center justify-center rounded-(--radius-control) border border-border bg-field px-3 hover:bg-hover active:opacity-70 disabled:opacity-40 ${focusRing}`}
      >
        <Text class="text-sm font-medium text-foreground">Retry</Text>
      </Button>
    </View>
  );
}

/** The steers sent in a reply that the agent has not taken in (`data-steer` parts no `steering-message` answers). */
export function untaken(message: AgentMessage) {
  const taken = new Set(message.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
  return message.parts.flatMap((part) => (part.type === "data-steer" && !taken.has(part.id ?? "") ? [part.data.text] : []));
}

const stepsOf = (segment: Segment) => (segment.kind === "work" ? segment.steps : null);
const steerOf = (segment: Segment) => (segment.kind === "steer" ? segment.text : null);

/**
 * Markdown in T3 Code's reading size and rhythm: body at 14pt, relaxed; blocks 10 apart (its 0.65rem), a heading set
 * off from what is above it more than from what it heads; lists hung on muted markers, a quote on a line at its side,
 * tables on hairlines with a tinted header, code in quiet bordered boxes, links in the info color without an underline.
 */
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

/** A message's words, as Markdown, streaming while the agent writes. */
const Words = (props: { segment: Segment; onLink?: (url: string) => void }) => (
  <TextView
    onLinkPress={({ url }) => props.onLink?.(url)}
    markdown={props.segment.kind === "text" ? props.segment.text : ""}
    options={{ streaming: props.segment.kind === "text" && props.segment.streaming }}
    classes={prose()}
    codeBlockActions={[{ id: "copy" }]}
  />
);
