// One session: its messages, as the AI SDK's UI parts, and the composer, which
// floats over the conversation: it scrolls on under the composer, fading into a
// blur (src/ui/progressive-blur.tsx), in a column a step wider than the
// composer's so it shows past its sides. In a terminal the composer sits below
// it. Phones keep the composer above the keyboard, and dragging the
// conversation puts the keyboard away (interactively on iOS, as Messages does).
// With a pointer a rail of the turns runs down the conversation's left
// (`turn-rail.tsx`), following the turn read and jumping to one; the subagents
// at work show over the composer (`subagents.tsx`), with the turn's to-do list
// (`todos.tsx`) and the prompts queued for after it (`queue.tsx`). A prompt sent
// while the agent works steers its turn or is queued, as the user's follow-up
// setting says (Alt+Return does the other).
//
// The views bind to the chat's state, which shares what a chunk did not change
// and publishes at most every 50 ms (`src/host/chat-state.ts`): what is derived
// from the messages is derived once (`computed`, equal while its content is), and
// every list is kept by ids (a turn's first message, a segment's first part, a
// call's id), so a streamed word reaches only the text view of its own part.
import { computed, keyboardFrame, List, reduceMotion, signal, Text, token, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowDown } from "nsh-icon-lucide";
import { ImageDrop } from "../composer/attachments";
import { Composer, type SendIntent } from "../composer/composer";
import { suggestionsFor } from "../composer/completions";
import { ComposerNotice, type Notice } from "../composer/notice";
import { agentHealth, type ModelCatalog, modelCatalog } from "../composer/model-picker";
import { promptSender } from "../composer/sender";
import { setDraft } from "../composer/drafts";
import { type Agent, agentIds, type Host, permissionModesOf, type SessionInfo } from "../host";
import { followLink } from "../app/links";
import { followUp } from "../settings/preferences";
import { folderName } from "../sidebar/sidebar";
import { focusRing } from "../ui/focus-ring";
import { blurs, floats, ProgressiveBlur } from "../ui/progressive-blur";
import { iconSize, small } from "../ui/scale";
import { keyboardDismissMode } from "../lib/platform";
import type { Approve } from "./approval";
import { turnClock } from "./clock";
import { Message, PendingSteers } from "./message";
import { conversationPosition, follow, railed } from "./position";
import { QueueBar } from "./queue";
import { ToolScope } from "./scope";
import { SubagentBar } from "./subagents";
import { TodoCard } from "./todos";
import { TurnRail } from "./turn-rail";
import { FailedTurn, Working } from "./turn-status";
import { imagesOf, lastPrompt, sameTurns, textOf, type Turn, turnsOf } from "./turns";

/** The composer's permission picker: the session's agent's modes, once the session is listed. */
const permissionOf = (host: Host, id: string, session: SessionInfo | undefined) =>
  session && { modes: permissionModesOf(session.agent), value: session.permissionMode, onChange: (mode: string) => host.setPermissionMode(id, mode) };

export { Message } from "./message";
export { turnsOf } from "./turns";
export { untaken } from "./segments";

/** A model's label from the catalog, any agent's; its id when the catalog does not list it. */
export const modelNameIn = (catalog: ModelCatalog | undefined) => (id: string) =>
  agentIds.flatMap((agent) => catalog?.[agent] ?? []).find((model) => model.id === id)?.label ?? id;

/** Room above the first turn, under the last, and between turns (the spacing scale's 24, 16 and 32). */
const top = 24;
const bottom = 16;
const between = 32;
/** How far the blur behind the floating composer reaches above it (its `-top-12`, 48): the end rests clear of it. */
const reach = 48;

const sameStrings = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((text, index) => text === b[index]);

/** A session's messages and composer: a phone's page, the desktop's main pane. */
export function Conversation(props: { host: Host; id: string }) {
  const chat = () => props.host.chat(props.id);
  const messages = () => chat().messages;
  const info = computed(() => props.host.sessions().find((session) => session.id === props.id));
  const busy = computed(() => chat().status === "submitted" || chat().status === "streaming");
  const started = computed(() => messages().length > 0);
  /** The turns: a turn whose messages did not change is the same turn, so only the streaming one's row sees the reply. */
  const turns = computed<Turn[]>((before) => turnsOf(messages(), before), { equals: sameTurns });
  /** The turn rail's ticks and the composer's Up-key history: each changes only when a prompt is sent. */
  const prompts = computed(() => turns().map((turn) => textOf(turn.messages[0])), { equals: sameStrings });
  const history = computed(() => messages().flatMap((message) => (message.role === "user" ? [textOf(message)] : [])), { equals: sameStrings });
  const railTurns = computed(() => turns().map((turn, index) => ({ key: turn.key, text: prompts()[index] })), { equals: (a, b) => a.length === b.length && a.every((tick, index) => tick.key === b[index].key && tick.text === b[index].text) });

  /** Every agent's models. A started session keeps its agent. */
  const catalog = modelCatalog(() => props.host);
  const health = agentHealth(() => props.host, catalog);
  const agent = (): Agent => info()?.agent ?? "claude-code";
  const workspace = () => info()?.workspace ?? props.host.home;
  const choose = async (next: Agent, model: string) => {
    await props.host.setAgent(props.id, next);
    await props.host.setModel(props.id, model);
  };

  const position = conversationPosition({ key: `${props.host.name}\n${props.id}`, turns: () => turns().length });
  const seconds = turnClock(messages, busy);
  /** The composer floats over the conversation, which scrolls under it: once started, but in a terminal. */
  const floating = () => started() && floats;
  /** The floating composer's height, with its blur's reach: the room kept under the last turn so it rests clear of both. */
  const dock = signal(0);
  const under = () => (floating() ? dock() + reach : 0);
  /** The software keyboard's height over the window (phones), which the composer stays above. */
  const keyboard = () => keyboardFrame().height;

  const agentNotice = (): Notice | undefined => {
    const issue = !started() && info() ? health.issues()[agent()] : undefined;
    return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: health.check }] } : undefined;
  };
  const sender = promptSender({ host: () => props.host, key: () => props.id, issue: agentNotice });
  const send = (intent: SendIntent = "send") => {
    const queue = busy() && (intent === "send" ? followUp() : intent) === "queue";
    // A steer waits at the end of the turn until the agent takes it in; a queued prompt waits over the composer.
    if (!queue) position.toEnd();
    // Images go with a new turn: a steer leaves them for the next, a queued prompt takes them along.
    return sender.submit(({ text, images }) => (queue ? props.host.queue : props.host.send)(props.id, text, images), { images: queue || !busy() });
  };
  /** A failed turn's Retry: its prompt again, as a new turn. */
  const retry = () => {
    const prompt = lastPrompt(messages());
    if (!prompt) return;
    const images = imagesOf(prompt);
    void sender.run(() => props.host.send(props.id, textOf(prompt), images.length ? images : undefined)).then((sent) => sent && position.toEnd());
  };
  const approve: Approve = (approvalId, decision) => props.host.approve(props.id, approvalId, decision);
  /** A link pressed in a reply: resolved against the session's workspace (`links.ts`). */
  const followIn = (url: string) => void followLink(props.host, workspace(), url);
  const modelName = computed(() => modelNameIn(catalog()));

  return (
    <ImageDrop count={sender.images().length} onAttach={(added) => sender.setImages([...sender.images(), ...added])} class="flex-1">
      <If when={started()}>
        <ToolScope.Provider value={{ host: props.host, session: props.id }}>
          <List
            ref={position.ref}
            each={turns()}
            keyExtractor={(turn) => turn.key}
            initialScrollAtEnd={!position.resume()}
            initialScrollIndex={position.resume()?.index}
            maintainVisibleContentPosition={{ autoscrollToBottomThreshold: follow, animated: !reduceMotion() }}
            estimatedItemSize={240}
            onScroll={position.onScroll}
            scrollEventThrottle={50}
            keyboardDismissMode={keyboardDismissMode}
            contentStyle={{ paddingTop: top, paddingBottom: bottom + under(), gap: between }}
            scrollbarInset={{ bottom: under() }}
            testID="conversation"
            class="flex-1"
          >
            {(turn, index) => {
              const last = () => index() === turns().length - 1;
              return (
                <View class="w-full max-w-(--thread-width) gap-6 self-center px-4">
                  <Each of={turn().messages} key={(message) => message.id}>
                    {(message) => <Message message={message()} onApprove={approve} modelName={modelName()} onLink={followIn} />}
                  </Each>
                  {/* Waiting on an approval, the tool's row says so and holds its actions: no second line under it. */}
                  <If when={busy() && !info()?.waiting && last()}>
                    <Working seconds={seconds()} />
                  </If>
                  <If when={!busy() && last() ? chat().error : undefined}>
                    {(error) => <FailedTurn message={error().message} onRetry={retry} retrying={sender.sending()} />}
                  </If>
                  <PendingSteers messages={turn().messages} live={busy() && last()} />
                </View>
              );
            }}
          </List>
        </ToolScope.Provider>
      </If>
      {/* Down the conversation's left, clear of the composer's column; at the end of a reply's turn, the last turn is read. */}
      <If when={railed && started()}>
        <View class="absolute top-0 left-0 justify-center" style={{ bottom: under(), pointerEvents: "box-none" }}>
          <TurnRail turns={railTurns()} current={position.reading()} onJump={position.jump} />
        </View>
      </If>
      {/* Over the home indicator; with the keyboard up, over the keyboard (whose height takes the inset's place). */}
      <View
        onLayout={({ bounds }) => dock.set(bounds.size.height)}
        style={{ pointerEvents: "box-none", paddingBottom: keyboard() || undefined }}
        class={`${keyboard() ? "" : "pb-[env(safe-area-inset-bottom)]"} ${floating() ? "absolute inset-x-0 bottom-0" : started() ? "" : "flex-1 justify-center"}`}
      >
        {/* Behind the composer, reaching a little above it: what scrolls under it blurs more the lower it goes. */}
        <If when={floating()}>
          <ProgressiveBlur class="absolute inset-x-0 -top-12 bottom-0" />
        </If>
        <If when={started() && position.away()}>
          <View class="absolute inset-x-0 bottom-full items-center pb-2" style={{ pointerEvents: "box-none" }}>
            <Button
              accessibilityLabel="Scroll to end"
              onPress={position.toEnd}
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
              <If when={folderName(info()?.workspace ?? "")}>{(name) => <Text class="text-center text-sm text-muted-foreground">in {name()}</Text>}</If>
            </View>
          </If>
          <SubagentBar host={props.host} session={props.id} />
          <TodoCard host={props.host} session={props.id} />
          <QueueBar host={props.host} session={props.id} busy={busy()} onError={sender.fail} />
          <If when={sender.notice()}>{(shown) => <ComposerNotice notice={shown()} />}</If>
          <Composer
            draft={sender.draft()}
            onDraft={(text) => setDraft(props.host, props.id, text)}
            onSend={(intent) => void send(intent)}
            onStop={() => void props.host.stop(props.id)}
            busy={busy()}
            disabled={sender.blocked()}
            history={history()}
            model={{ catalog: catalog(), agent: agent(), model: info()?.model, lockedAgent: started() ? info()?.agent : undefined, onChange: choose, agentIssues: health.picker() }}
            permission={permissionOf(props.host, props.id, info())}
            docked={started()}
            attachments={{ images: sender.images(), onChange: sender.setImages }}
            suggestions={suggestionsFor(props.host, agent(), workspace())}
          />
        </View>
      </View>
    </ImageDrop>
  );
}
