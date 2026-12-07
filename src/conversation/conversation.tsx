import { messageOf } from "../lib/errors";
import { selectRun } from "../composer/selection";
// One session. The composer floats over the scrolling conversation (below it in a terminal). Chat state shares
// unchanged parts and publishes at most every 50 ms (`src/host/chat-state.ts`); derived values use `computed` with
// equality and lists are keyed, so a streamed word reaches only its own text view.
import { computed, keyboardFrame, List, type ListRef, reduceMotion, signal, Text, token, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../ui/glyph";
import { streaming } from "../ui/motion";
import { ArrowDown } from "nsh-icon-lucide";
import { AttachmentDrop } from "../composer/attachments";
import { Composer, composerBand } from "../composer/composer";
import { suggestionsFor } from "../composer/completions";
import { ComposerNotice, type Notice } from "../composer/notice";
import { promptSender } from "../composer/sender";
import { setDraft } from "../composer/drafts";
import { type Agent, agentIds, agents, busy as turnBusy, defaultAgent, type Host, permissionModesOf, type SessionInfo } from "../host";
import { isAgent } from "../host/agents";
import { followLink } from "../app/links";
import { display, followUp } from "../theme/preferences";
import { floats, material } from "../ui/material";
import { ProgressiveBlur } from "../ui/progressive-blur";
import { iconSize, small } from "../ui/scale";
import { conventions } from "../lib/traits";
import type { Approve } from "./approval";
import { turnClock } from "./clock";
import { disclosure, onToggleSteps, stepsOpen } from "./disclosure";
import { foldTurn } from "./fold";
import { PendingSteers, Prompt } from "./message";
import { conversationPosition, follow, railed } from "./position";
import { QueueBar } from "./queue";
import { ToolScope } from "./scope";
import { SubagentBar } from "./subagents";
import { TodoCard } from "./todos";
import { TurnRail } from "./turn-rail";
import { FailedTurn, TurnReply } from "./turn";
import { sameTurns, textOf, type Turn, turnsOf } from "./turns";
import { type SendIntent } from "../composer/send-controls";
import { type ModelCatalog, modelCatalog } from "../composer/models";
import { nameOf } from "../lib/path";
import { focusRing, hover, press } from "../ui/states";
import { compact, short } from "../ui/space";

const permissionOf = (host: Host, id: string, session: SessionInfo | undefined) =>
  session && { modes: permissionModesOf(session.agent), value: session.permissionMode, onChange: (mode: string) => host.setPermissionMode(id, mode) };

/** A model's label from the harness that ran the turn. */
const modelNameIn = (catalog: ModelCatalog | undefined) => (id: string, harness?: string) => {
  const models = harness ? isAgent(harness) ? catalog?.[harness] : undefined : agentIds.flatMap((agent) => catalog?.[agent] ?? []);
  return models?.find((model) => model.id === id)?.label ?? id;
};

// Room above the first turn, under the last, and between turns.
const top = 24;
const bottom = 16;
const between = 32;

const sameStrings = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((text, index) => text === b[index]);

export function Conversation(props: { host: Host; id: string }) {
  const chat = () => props.host.chat(props.id);
  const messages = () => chat().messages;
  const info = computed(() => props.host.sessions().find((session) => session.id === props.id));
  const busy = computed(() => turnBusy(chat().status));
  // The window's layout changes at once while words arrive: a glide would animate the growing rows with it.
  streaming(busy);
  // Whether the room around the conversation is compact (its Region's, else the window's): summaries say less.
  const inCompact = compact();
  const started = computed(() => messages().length > 0);
  const turns = computed<Turn[]>((before) => turnsOf(messages(), before), { equals: sameTurns });
  const prompts = computed(() => turns().map((turn) => textOf(turn.messages[0])), { equals: sameStrings });
  const history = computed(() => messages().flatMap((message) => (message.role === "user" ? [textOf(message)] : [])), { equals: sameStrings });
  // Rows ask whether they are the last by key, so a streamed word or an older page changes no other row's bindings.
  const lastKey = computed(() => turns().at(-1)?.key);
  const railTurns = computed(() => turns().map((turn, index) => ({ key: turn.key, text: prompts()[index] })), { equals: (a, b) => a.length === b.length && a.every((tick, index) => tick.key === b[index].key && tick.text === b[index].text) });

  const agent = (): Agent => info()?.agent ?? defaultAgent;
  const catalog = modelCatalog(() => props.host, agent);
  const workspace = () => info()?.workspace ?? props.host.home;
  let selecting = false;
  const choose = (next: Agent, model: string) => {
    if (selecting) return;
    const session = info();
    if (next === session?.agent && !session.model && catalog()?.[next]?.some((entry) => entry.isDefault && entry.id === model)) return;
    selecting = true;
    void selectRun(props.host, props.id, next, model).catch((error) => sender.fail(messageOf(error))).finally(() => { selecting = false; });
  };

  const position = conversationPosition({ key: `${props.host.id}\n${props.id}`, turns: () => turns().length });
  const seconds = turnClock(messages, busy);
  const floating = () => started() && floats;
  const dock = signal(0);
  const list = signal<ListRef>();
  // The list scrolls under the floating composer: its content ends the dock's height (and a gap) above the bottom.
  const under = () => (floating() ? dock() + token("pane-inset") : bottom);
  const keyboard = () => keyboardFrame().height;
  // A soft keyboard in a short window (a phone on its side) leaves room for the composer alone: what sits over it
  // waits for the keyboard to go.
  const cramped = () => short() && keyboard() > 0;

  const agentNotice = (): Notice | undefined => {
    const issue = !started() && info() ? catalog.issues()[agent()] : undefined;
    return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: () => catalog.check() }] } : undefined;
  };
  const sender = promptSender({ host: () => props.host, key: () => props.id, issue: agentNotice });
  const send = (intent: SendIntent = "send") => {
    const steer = busy();
    const queue = steer && (intent === "send" ? followUp() : intent) === "queue";
    // A steer leaves files for the next turn.
    const sent = sender.submit(({ text, files }) => (queue ? props.host.queue : props.host.send)(props.id, text, files), { files: queue || !steer });
    // Queued prompts wait over the composer; steers at the end of the running turn; a prompt starts a turn of its own.
    if (queue) return sent;
    if (steer) return (position.toEnd(), sent);
    return position.toNewTurn(sent);
  };
  const retry = () => void sender.run(() => props.host.regenerate(props.id)).then((sent) => sent && position.toEnd());
  const approve: Approve = (approvalId, decision) => props.host.approve(props.id, approvalId, decision);
  const followIn = (url: string) => void followLink(props.host, workspace(), url);
  const modelName = computed(() => modelNameIn(catalog()));

  // Rows find their session's open states and file actions through this.
  const scope = { host: props.host, session: props.id };
  /** The sections with steps of turn `index`. */
  const stepsOf = (index: number) => {
    const turn = turns()[index];
    const replies = turn?.messages.filter((message) => message.role !== "user") ?? [];
    const live = busy() && index === turns().length - 1;
    return turn ? foldTurn(turn.key, replies, { live, showReasoning: display().showReasoning }).sections.filter((section) => section.logged > 0) : [];
  };
  /** Opens the steps of the turn being read (or the nearest one above with steps), or closes them, putting its top in view. */
  onToggleSteps(scope, () => {
    for (let index = Math.min(position.reading(), turns().length - 1); index >= 0; index--) {
      const sections = stepsOf(index);
      if (!sections.length) continue;
      const open = sections.some((section) => stepsOpen(scope, section.key));
      const choices = disclosure(scope);
      sections.forEach((section) => choices.choose(section.key, !open));
      if (open) position.reveal(index);
      return;
    }
  });

  return (
    <AttachmentDrop count={sender.files().length} onAttach={(added) => sender.setFiles([...sender.files(), ...added])} class="flex-1">
      <If when={started()}>
        <ToolScope.Provider value={scope}>
          {/* Turns keep their objects while unchanged (`turnsOf`) and are matched by key, so an update reaches only the
              rows that changed; NSH keeps the rows on screen in place as turns come in above them (an older page)
              while the newest grows below, with no change fed in steps. */}
          <List
            ref={(node) => (list.set(node), position.ref(node))}
            each={turns()}
            keyExtractor={(turn) => turn.key}
            initialScrollAtEnd={!position.resume()}
            initialScrollIndex={position.resume()?.index}
            maintainVisibleContentPosition={{ autoscrollToBottomThreshold: follow, animated: !reduceMotion() }}
            estimatedItemSize={240}
            onScroll={position.onScroll}
            scrollEventThrottle={50}
            keyboardDismissMode={conventions.keyboardDismiss}
            contentStyle={{ paddingTop: top, paddingBottom: under(), gap: between }}
            scrollbarInset={{ bottom: floating() ? dock() : 0 }}
            testID="conversation"
            class="flex-1"
          >
            {(turn, index) => {
              const last = () => turn().key === lastKey();
              return (
                <View class="w-full max-w-(--thread-width) gap-6 self-center px-4">
                  <If when={turn().messages[0]?.role === "user" ? turn().messages[0] : undefined}>{(prompt) => <Prompt message={prompt()} />}</If>
                  <TurnReply
                    turn={turn()}
                    live={busy() && last()}
                    waiting={!!info()?.waiting}
                    seconds={last() ? seconds() : 0}
                    hold={busy() && last() && !position.following()}
                    modelName={modelName()}
                    compact={inCompact()}
                    onHide={() => position.reveal(index())}
                    onApprove={approve}
                    onLink={followIn}
                  />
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
      <If when={railed() && started()}>
        <View class="absolute top-0 left-0 justify-center" style={{ bottom: under(), pointerEvents: "box-none" }}>
          <TurnRail turns={railTurns()} current={position.reading()} onJump={position.jump} />
        </View>
      </If>
      {/* Sits above the home indicator, or above the keyboard when it is up. */}
      <View
        onLayout={({ bounds }) => dock.set(bounds.size.height)}
        style={{ pointerEvents: "box-none", paddingBottom: keyboard() || undefined }}
        class={`${keyboard() ? "" : "pb-[env(safe-area-inset-bottom)]"} ${floating() ? "absolute inset-x-0 bottom-0" : started() ? "" : "flex-1 justify-center"}`}
      >
        <If when={floating()}>
          {/* Behind the composer: from the page's bottom edge up to the dock's top. */}
          <ProgressiveBlur class="absolute inset-0" />
        </If>
        <If when={started() && position.away()}>
          <View class="absolute inset-x-0 bottom-full items-center pb-2" style={{ pointerEvents: "box-none" }}>
            <Button
              accessibilityLabel="Scroll to end"
              onPress={position.toEnd}
              style={material("bar").style}
              class={`${small} flex-row items-center gap-1.5 rounded-full px-3 ${press.give} ${material("bar").class} ${hover("hover:bg-accent")} ${press.fill()} ${focusRing}`}
            >
              <Icon icon={ArrowDown} size={iconSize.inline} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground">Scroll to end</Text>
            </Button>
          </View>
        </If>
        <View class={`w-full max-w-(--content-width) gap-2 self-center px-4 ${composerBand()}`}>
          <If when={!cramped()}>
            <If when={!started()}>
              <View class="gap-1.5 pb-4">
                <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
                <If when={nameOf(info()?.workspace ?? "")}>{(name) => <Text class="text-center text-sm text-muted-foreground">in {name()}</Text>}</If>
              </View>
            </If>
            <SubagentBar host={props.host} session={props.id} />
            <TodoCard host={props.host} session={props.id} />
            <QueueBar host={props.host} session={props.id} busy={busy()} onError={sender.fail} />
          </If>
          <If when={sender.notice()}>{(shown) => <ComposerNotice notice={shown()} />}</If>
          <Composer
            draft={sender.draft()}
            onDraft={(text) => setDraft(props.host, props.id, text)}
            onSend={(intent) => void send(intent)}
            onStop={() => void props.host.stop(props.id)}
            busy={busy()}
            disabled={sender.blocked()}
            history={history()}
            model={{ catalog: catalog(), agent: agent(), model: info()?.model, lockedAgent: busy() ? agent() : undefined, onChange: choose, agentIssues: catalog.picker(), loadModels: catalog.load }}
            effort={agents[agent()].harness.supportsEffort ? {
              value: info()?.effort ?? "provider-default",
              onChange: (effort) => void props.host.setEffort(props.id, effort).catch((error) => sender.fail(messageOf(error))),
            } : undefined}
            nativeOptions={info()?.nativeOptions}
            onNativeOption={(id, value) => void props.host.setHarnessOption(props.id, id, value).catch((error) => sender.fail(messageOf(error)))}
            permission={permissionOf(props.host, props.id, info())}
            docked={started()}
            attachments={{ files: sender.files(), onChange: sender.setFiles }}
            suggestions={suggestionsFor(props.host, agent(), workspace())}
            scrollEdge={list()}
          />
        </View>
      </View>
    </AttachmentDrop>
  );
}
