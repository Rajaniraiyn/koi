// One session. The composer floats over the scrolling conversation (below it in a terminal). Chat state shares
// unchanged parts and publishes at most every 50 ms (`src/host/chat-state.ts`); derived values use `computed` with
// equality and lists are keyed, so a streamed word reaches only its own text view.
import { messageOf } from "../lib/errors";
import { sleep } from "../lib/sleep";
import { sameItems } from "../lib/same";
import { selectRun } from "../composer/selection";
import { cleanup, computed, createAnimatedValue, effect, keyboardFrame, List, type ListRef, reduceMotion, signal, Text, token, untracked, View } from "nsh";
import { freezeWhileHidden } from "../lib/freeze";
import { sessionViews } from "../lib/view-state";
import { Button } from "nsh/base";
import { Icon } from "../ui/glyph";
import { paced, streaming } from "../ui/motion";
import { AttachmentDrop } from "../composer/attachments";
import { Composer, composerBand } from "../composer/composer";
import { PendingAnnouncer, PendingCards, PendingPanel, pendingDock } from "../composer/pending";
import { suggestionsFor } from "../composer/completions";
import { type Notice, TrayNotice } from "../composer/tray";
import { promptSender } from "../composer/sender";
import { setDraft } from "../composer/drafts";
import { type Agent, agentIds, agents, busy as turnBusy, defaultAgent, type Host, type SessionInfo } from "../host";
import { permissionModesIn } from "../harness/access";
import type { NativeOption } from "../harness/settings";
import { interruptsOf, isAgent } from "../host/agents";
import { usersOf } from "../host/chat-index";
import { wakeOf } from "../host/messages";
import { sessionOf } from "../host/session-table";
import { queries } from "../host/queries";
import { followLink, type OnLink } from "../app/links";
import { display, followUp } from "../theme/preferences";
import { floats, material } from "../ui/material";
import { ProgressiveBlur } from "../ui/progressive-blur";
import { iconSize, small } from "../ui/scale";
import { conventions } from "../lib/traits";
import type { Approve } from "./approval";
import { turnClock } from "./clock";
import { disclosure, onToggleSteps, stepsOpen } from "./disclosure";
import { firstWindow } from "./settle";
import { foldTurn } from "./fold";
import { PendingSteers, Prompt } from "./message";
import { conversationPosition, follow, tracker } from "./position";
import { QueueBar } from "./queue";
import { StaleCache } from "./stale-cache";
import { readRun } from "./run-reader";
import { ToolScope, useChatLease } from "./scope";
import { TodoCard } from "./todos";
import { promptIndex } from "./prompt-index";
import { flasher } from "./flash";
import { revealed, revealMessage, revealOf, searchHitOf } from "./reveal";
import { railPlace, TurnRail } from "./turn-rail";
import { TurnScrubber } from "./turn-scrubber";
import { FailedTurn, TurnReply } from "./turn";
import { pageSize, transcript } from "./transcript";
import { sameTurns, textOf, type Turn, turnsOf } from "./turns";
import { TopEdge } from "./top-edge";
import { WakeDivider } from "./wake";
import { type SendIntent } from "../composer/send-controls";
import type { RecallPrompt } from "../composer/recall";
import { type ModelCatalog, modelCatalog } from "../composer/models";
import { nameOf } from "../lib/path";
import { focusRing, hover, press } from "../ui/states";
import { short } from "../ui/space";
import { Contained } from "../ui/error-boundary";
import * as icon from "../ui/icon";

const permissionOf = (host: Host, id: string, session?: SessionInfo, native?: readonly NativeOption[]) =>
  session && {
    modes: permissionModesIn(agents[session.agent].harness, native), value: session.permissionMode, native: agents[session.agent].harness.nativeModes,
    onChange: (mode: string) => host.setPermissionMode(id, mode),
  };

/** A model's label from the harness that ran the turn. */
const modelNameIn = (catalog?: ModelCatalog) => (id: string, harness?: string) => {
  const searched = harness === undefined ? agentIds : [harness].filter(isAgent);
  return searched.flatMap((agent) => catalog?.[agent] ?? []).find((model) => model.id === id)?.label ?? id;
};

// Room above the first turn, under the last, and between turns.
const top = 24;
const bottom = 16;
const between = 32;
/** Ms after a conversation is built before its prompt tracker is. */
const railDelay = 60;


type HistoryScope = { host: Host; id: string; before: number };

/**
 * Above the first turn, while the store has earlier messages: a quiet line while a read runs, and, where one failed or
 * the machine is out of reach, the one button that stands in for the reader's own scrolling. It keeps its height while
 * there is more, so it coming and going never moves the turns.
 */
function Earlier(props: { window: ReturnType<typeof transcript> }) {
  return (
    <If when={props.window.earlier()}>
      <View class="h-10 items-center justify-center">
        <If when={props.window.error()} else={<If when={props.window.loading()}><Text class="text-xs text-muted-foreground">Loading older messages…</Text></If>}>
          {(error) => (
            <View class="items-center">
              <Button
                accessibilityLabel="Retry loading earlier messages"
                onPress={() => void props.window.retry()}
                class={`${small} items-center justify-center rounded-full px-3 ${hover("hover:bg-accent")} ${focusRing}`}
              >
                <Text class="text-sm text-muted-foreground">{error().offline ? "Offline. Retry" : "Retry"}</Text>
              </Button>
              <If when={!error().offline}><Text class="text-xs text-muted-foreground">{error().message}</Text></If>
            </View>
          )}
        </If>
      </View>
    </If>
  );
}

export function Conversation(props: { host: Host; id: string }) {
  useChatLease(() => props.host, () => props.id);
  const chat = () => props.host.chat(props.id);
  const messages = () => chat().messages;
  const indexed = signal<{ key: string; prompts: { id: string; recall: RecallPrompt }[]; before?: number }>();
  /** Where the shell shows: the machine and the session, which are data (this conversation stays as another session shows). */
  const key = computed(() => `${props.host.id}\n${props.id}`);
  /** The composer's place: this session's draft, written to by its own id and machine even after another session shows (dictation's last words). */
  const place = computed(() => {
    const { host, id } = props;
    return { key: key(), write: (text: string) => setDraft(host, id, text) };
  });
  const indexedHere = () => { const read = indexed(); return read?.key === key() ? read : undefined; };
  const recentBefore = () => props.host.historyBefore?.(props.id);
  let disposed = false;
  cleanup(() => { disposed = true; });
  // The messages the conversation draws: the chat's, and the store's pages before them, read as the reader nears the top
  // (`transcript.ts`).
  const window = transcript({
    live: messages,
    base: recentBefore,
    key,
    history: () => {
      const read = props.host.history?.bind(props.host);
      const id = props.id;
      return read && ((before) => read(id, before, { previews: true }));
    },
    steps: () => {
      const host = props.host;
      const id = props.id;
      return host.steps && ((message, ordinal, run) => readRun(host, id, message, ordinal, run, true));
    },
    online: () => props.host.connection?.() !== "offline",
  });
  // A paired host's recent window can move forward when a turn starts, or the session changes: its prompt index starts over.
  effect(() => {
    void [key(), recentBefore()];
    untracked(() => indexed.set(undefined));
  });
  const info = computed(() => sessionOf(props.host, props.id));
  /** The session's workspace as a value: every row of its transcript reads this one, not the session list. */
  const workspaceOf = computed(() => info()?.workspace);
  const busy = computed(() => turnBusy(chat().status));
  /** Whether this session's agent can be interrupted to send a message at once. */
  const interruptible = () => { const agent = info()?.agent; return !!agent && isAgent(agent) && interruptsOf(agent); };
  // The window's layout changes at once while words arrive: a glide would animate the growing rows with it.
  streaming(busy);
  // A session the store says has messages draws the transcript form (the composer docked) from the first frame, while its
  // page is still being read: the new-session form (the composer in the middle) is only for a session with none.
  // The prompt tracker is not the first frame's: its ticks (one view or more per prompt, a hundred and more in a long
  // session) mount once the transcript's rows have, so a switch paints the turns first.
  // The settle gate: the first commit after a switch draws the first turns only (`settle.ts`), and what can wait (the rest of
  // the turns, the tracker, filling the viewport from the store) comes once it has stood for `railDelay`.
  const settledFor = signal<string>();
  const settled = computed(() => settledFor() === key());
  const started = computed(() => messages().length > 0 || info()?.hasMessages === true);
  const turns = computed<Turn[]>((before) => turnsOf(window.messages(), before), { equals: sameTurns });
  const turnKeys = computed(() => turns().map(({ key }) => key), { equals: sameItems });
  // The row the reader left the session at, taken as the session comes to show: the first commit draws from there.
  const leftAt = computed(() => {
    void key();
    const anchor = untracked(() => sessionViews.peek(key())?.anchor);
    return typeof anchor === "object" ? anchor.row : undefined;
  });
  /** The turns the list holds: the first ones until the switch has settled, then all. */
  const drawn = computed<Turn[]>(() => (settled() ? turns() : [...firstWindow(turns(), leftAt())]), { equals: sameTurns });
  const drawnKeys = computed(() => drawn().map(({ key }) => key), { equals: sameItems });
  /** The session whose place has been read back to (or could not be): its list is made. Cleared as another session shows. */
  const placed = signal<string>();
  /**
   * The place in the store the reader left the session at, while it is older than the pages held (a chat read again holds only
   * its recent ones). The list is made once the pages back to it are in, so it opens there with the turns around it
   * (`firstWindow`), not at the end and not with everything in between.
   */
  const owedPlace = computed(() => {
    const here = key();
    if (placed() === here) return;
    const anchor = untracked(() => sessionViews.peek(here)?.anchor);
    if (typeof anchor !== "object" || anchor.ordinal === undefined || window.cursor() <= anchor.ordinal) return;
    return anchor.ordinal;
  });
  effect(() => {
    const ordinal = owedPlace();
    if (ordinal === undefined) return;
    const here = untracked(key);
    untracked(() => void window.reach(ordinal).then(() => untracked(key) === here && placed.set(here)));
  });
  let settling: ReturnType<typeof setTimeout> | undefined;
  let armedFor: string | undefined;
  cleanup(() => clearTimeout(settling));
  effect(() => {
    const here = key();
    const there = turns().length > 0 && owedPlace() === undefined;
    untracked(() => {
      if (armedFor !== here) {
        armedFor = here;
        clearTimeout(settling);
        settling = undefined;
      }
      if (!there || settling !== undefined || settled()) return;
      settling = setTimeout(() => { settling = undefined; settledFor.set(here); }, railDelay);
    });
  });
  // The prompt index covers what lies before the chat's own messages.
  const promptBefore = () => {
    const live = recentBefore();
    const page = indexedHere();
    if (live === undefined || (page && page.before === undefined)) return;
    return page?.before ?? live;
  };
  // Reads of the prompt index follow the cursor, so a window that moved cannot take an old answer.
  function scopeBefore(readBefore: () => number | undefined) {
    const cursor = computed(readBefore);
    return computed<HistoryScope | undefined>(() => {
      const before = cursor();
      if (before !== undefined) return { host: props.host, id: props.id, before };
    });
  }
  const promptScope = scopeBefore(promptBefore);
  let readingPrompts: { scope: HistoryScope; promise: Promise<void> } | undefined;
  function loadEarlierPrompts() {
    const scope = promptScope();
    if (!scope) return Promise.resolve();
    const { host, id, before } = scope;
    const prompt = host.prompt;
    if (!host.prompts || !prompt) return Promise.resolve();
    if (readingPrompts?.scope === scope) return readingPrompts.promise;
    const promise = host.prompts(id, before).then((page) => {
      if (disposed || readingPrompts !== read || promptScope() !== scope) return;
      const prompts = [...page.rows].reverse().map(({ id: message }) => ({ id: message, recall: { text: () => prompt.call(host, id, message) } }));
      indexed.set({ key: key(), prompts: [...prompts, ...(indexedHere()?.prompts ?? [])], before: page.before });
    }).finally(() => {
      if (readingPrompts === read) readingPrompts = undefined;
    });
    const read = { scope, promise };
    readingPrompts = read;
    return promise;
  }
  // The prompts to recall: the index's older ones, then those of the messages held and the chat's (the window's may be fewer).
  // The chat keeps its prompts as its replies change (`ChatIndex.users`): a streamed chunk filters none.
  const heldUsers = computed(() => window.held().filter((message) => message.role === "user"), { equals: sameItems });
  const users = computed(() => [...heldUsers(), ...usersOf(chat())], { equals: sameItems });
  const history = computed<RecallPrompt[]>(() => {
    const ids = new Set(users().map(({ id }) => id));
    return [...(indexedHere()?.prompts ?? []).flatMap(({ id, recall }) => ids.has(id) ? [] : [recall]), ...users().map(textOf)];
  }, { equals: sameItems });
  // Rows ask whether they are the last by key, so a streamed word or an older page changes no other row's bindings.
  const lastKey = computed(() => turns().at(-1)?.key);
  // The prompt tracker lists every prompt of the session: the store's (`prompt-index.ts`, read once as it opens), then the
  // ones drawn. A streamed word changes none of them.
  const entries = promptIndex({
    host: () => props.host,
    session: () => props.id,
    key,
    older: () => recentBefore() !== undefined,
    cursor: window.cursor,
    users,
  });
  const slot = computed(() => new Map(entries().map((entry, index) => [entry.id, index])));
  /** The prompt turn `index` belongs to: its own, or the nearest before it (an autonomous turn between prompts); before any drawn, the one ahead of the first drawn. */
  const promptOf = (index: number) => {
    const drawn = turns();
    const places = slot();
    for (let at = Math.min(index, drawn.length - 1); at >= 0; at--) {
      const found = places.get(drawn[at].key);
      if (found !== undefined) return found;
    }
    const first = drawn.findIndex(({ key }) => places.has(key));
    return Math.max(0, (places.get(drawn[first]?.key ?? "") ?? 0) - 1);
  };

  const agent = (): Agent => info()?.agent ?? defaultAgent;
  const catalog = modelCatalog(() => props.host, agent);
  const workspace = () => info()?.workspace ?? props.host.home;
  const discoveredOptions = queries.composerOptions(() => {
    const session = info();
    return props.host.scopedHarnessOptions && session && !session.nativeOptions && agents[session.agent].harness.discoverOptions && !catalog.issues()[session.agent]
      ? [props.host, session.agent, session.workspace, session.model ?? "", session.id]
      : undefined;
  });
  let selecting = false;
  const choose = (next: Agent, model: string) => {
    if (selecting) return;
    const session = info();
    if (next === session?.agent && !session.model && catalog()?.[next]?.some((entry) => entry.isDefault && entry.id === model)) return;
    selecting = true;
    void selectRun(props.host, props.id, next, model).catch((error) => sender.fail(messageOf(error))).finally(() => { selecting = false; });
  };

  const position = conversationPosition({
    key,
    turns: turnKeys,
    rows: drawnKeys,
    ordinals: () => {
      const held = window.messages();
      const first = window.cursor();
      const known = recentBefore() !== undefined;
      return (row) => {
        const at = known ? held.findIndex(({ id }) => id === row) : -1;
        return at < 0 ? undefined : first + at;
      };
    },
  });
  const railCurrent = computed(() => promptOf(position.reading()));
  const railSpan = computed(() => ({ first: promptOf(position.viewing().first), last: promptOf(position.viewing().last) }), { equals: (a, b) => a.first === b.first && a.last === b.last });
  /** The prompt whose page is being read for a jump: the tracker shows it as current meanwhile. */
  const reaching = signal<number>();
  // What the tracker shows: the session's, once the switch has settled; before, what it showed (`lib/freeze.ts`).
  const tracked = freezeWhileHidden(() => ({ entries: entries(), current: railCurrent(), span: railSpan(), pending: reaching() }), settled);
  const jumpToSettled = (index: number, glide: boolean) => void (settled() && jumpTo(index, glide));
  let jumps = 0;
  /**
   * Goes to prompt `index`. A prompt whose page is not drawn is read first: the list is one unbroken run, so the pages
   * between the oldest drawn and it are read too (`transcript.reach`, a page at a time, each after the last), and nothing
   * before it; the list then goes to it at once, a glide through rows not measured yet lands short.
   */
  async function jumpTo(index: number, glide: boolean) {
    const entry = entries()[index];
    if (!entry) return;
    const mine = ++jumps;
    const session = untracked(key);
    const at = () => turns().findIndex(({ key }) => key === entry.id);
    if (at() < 0) {
      reaching.set(index);
      const reached = entry.ordinal !== undefined && (await window.reach(entry.ordinal));
      if (mine === jumps) reaching.set(undefined);
      if (mine !== jumps || disposed || !reached || untracked(key) !== session) return;
      // The list takes the pages in with the next frame.
      await sleep(0);
      if (mine !== jumps || disposed || untracked(key) !== session) return;
      glide = false;
    }
    const found = at();
    if (found >= 0) position.jump(found, glide);
  }
  const seconds = turnClock(messages, busy, key);
  const floating = () => started() && floats;
  const dock = signal(0);
  /** The pane's width: the rail sits in a gutter of its own while the room beside the thread holds it, else over the thread's edge. */
  const pane = signal(0);
  /** The list made for a session, and whose it is: the shell stays as another session shows, so a list that is going is not this session's. */
  const made = signal<{ key: string; node: ListRef }>();
  const list = () => (made()?.key === key() ? made()?.node : undefined);
  const flashes = flasher();
  // Another session shows: a jump or a landing under way is not its, nor is a turn marked, nor a tracker's page being read.
  effect(() => {
    void key();
    untracked(() => {
      jumps++;
      reaching.set(undefined);
      flashes.stop();
      placed.set(undefined);
    });
  });
  /**
   * Lands on the message at `ordinal` (a place in the store, a search hit's): the pages back to it are read, as a jump to a far
   * prompt's are, then the list goes to the turn holding it at once and the turn is marked for a moment.
   */
  async function land(ordinal: number) {
    const mine = ++jumps;
    const session = untracked(key);
    const reached = await window.reach(ordinal);
    if (mine !== jumps || disposed || !reached || untracked(key) !== session) return;
    // The list takes the pages in with the next frame.
    await sleep(0);
    if (mine !== jumps || disposed || untracked(key) !== session) return;
    // The turn may lie outside the first commit's: the rest is drawn now, and the list takes it in with the next frame.
    if (!untracked(settled)) {
      settledFor.set(session);
      await sleep(0);
      if (mine !== jumps || disposed || untracked(key) !== session) return;
    }
    const message = window.messages()[ordinal - window.cursor()];
    const at = message ? turns().findIndex((turn) => turn.messages.includes(message)) : -1;
    if (at < 0) return;
    position.jump(at, false);
    flashes.flash(turns()[at].key);
  }
  // A search's hit for the session shown (the sidebar's search leaves its best one) is asked once as the session comes to show.
  effect(() => {
    const host = props.host;
    const id = props.id;
    untracked(() => {
      const hit = searchHitOf(host, id);
      if (hit) revealMessage(host, id, hit.ordinal);
    });
  });
  // Asked to land on a message, once the list is there with turns in it.
  const listed = computed(() => !!list() && turns().length > 0);
  effect(() => {
    const ask = revealOf(props.host, props.id);
    if (!ask || !listed()) return;
    untracked(() => {
      revealed(ask);
      void land(ask.ordinal);
    });
  });
  // A window that does not fill the viewport cannot be scrolled to its top, where older messages are asked for: it is filled,
  // a page at a time, until the viewport's start lies inside it (the first turn is the first row, and its top is not scrolled
  // past: an offset below 0 is the space the list keeps above its content). Measured, not counted: a turn of big outputs fills a
  // viewport alone, and a page of those is megabytes to read and check.
  effect(() => {
    if (!settled() || !window.earlier() || window.loading() || window.error()) return;
    const count = window.messages().length;
    const node = list();
    untracked(() => {
      const fill = (short: boolean) => !disposed && short && void window.up();
      if (!node) return void fill(count < pageSize);
      void node.measureScrollPosition().then((place) => fill(place ? place.index === 0 && place.offset <= 0 : count < pageSize), () => fill(count < pageSize));
    });
  });
  // The list feeds its scroll offset here; the top edge binds to it (`top-edge.tsx`).
  const scrolled = createAnimatedValue(0);
  // The list scrolls under the floating composer: its content ends the dock's height (and a gap) above the bottom.
  const under = () => (floating() ? dock() + token("pane-inset") : bottom);
  const keyboard = () => keyboardFrame().height;
  /** The composer floats over the turns, sits under them (a terminal), or stands in the middle of a session not started. */
  const dockPlace = () => {
    if (floating()) return "absolute inset-x-0 bottom-0";
    return started() ? "" : "flex-1 justify-center";
  };
  // A soft keyboard in a short window (a phone on its side) leaves room for the composer alone: what sits over it
  // waits for the keyboard to go.
  const cramped = () => short() && keyboard() > 0;

  const agentNotice = (): Notice | undefined => {
    const issue = !started() && info() ? catalog.issues()[agent()] : undefined;
    return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: () => catalog.check() }] } : undefined;
  };
  const pending = pendingDock({ get host() { return props.host; }, get session() { return props.id; } });
  const sender = promptSender({ host: () => props.host, key: () => props.id, issue: agentNotice });
  const send = (intent: SendIntent = "send") => {
    const steer = busy();
    const queue = steer && (intent === "send" ? followUp() : intent) === "queue";
    // A steer takes the files with it, as a prompt does.
    const sent = sender.submit(({ text, files }) => (queue ? props.host.queue : props.host.send)(props.id, text, files));
    // Queued prompts wait over the composer; steers at the end of the running turn; a prompt starts a turn of its own.
    if (queue) return sent;
    if (steer) return (position.toEnd(), sent);
    return position.toNewTurn(sent);
  };
  const retry = () => void sender.run(() => props.host.regenerate(props.id)).then((sent) => sent && position.toEnd());
  const approve: Approve = (approvalId, decision) => props.host.approve(props.id, approvalId, decision);
  const followIn: OnLink = (url, modifiers) => void followLink(props.host, workspace(), url, { modifiers });
  const modelName = computed(() => modelNameIn(catalog()));

  // Rows find their session's open states and file actions through this: one for each session the shell shows, which the
  // rows made for it keep (a row of the session before never reads the next one's).
  const scope = computed(() => ({ host: props.host, session: props.id, answersBelow: true as const, workspace: workspaceOf, openRun: window.fill }));
  /** The expandable groups in turn `index`. */
  const groupsOf = (index: number) => {
    const turn = turns()[index];
    const replies = turn?.messages.filter((message) => message.role !== "user") ?? [];
    const live = busy() && index === turns().length - 1;
    if (!turn) return [];
    const { activity, showReasoning } = display();
    return foldTurn(turn.key, replies, { live, activity, showReasoning }).sections.flatMap((section) =>
      section.blocks.flatMap((block) => block.kind === "log" && block.items.length > 1 ? [{ key: block.key, count: block.items.length }] : []),
    );
  };
  /** Opens the steps of the turn being read (or the nearest one above with steps), or closes them, putting its top in view. */
  effect(() => {
    const here = scope();
    return onToggleSteps(here, () => {
      for (let index = Math.min(position.reading(), turns().length - 1); index >= 0; index--) {
        const groups = groupsOf(index);
        if (!groups.length) continue;
        const open = groups.some(({ key, count }) => stepsOpen(here, key, count));
        const choices = disclosure(here);
        groups.forEach(({ key }) => choices.choose(key, !open));
        if (open) position.reveal(turns()[index].key);
        return;
      }
    });
  });

  return (
    <AttachmentDrop count={sender.files().length} onAttach={(added) => sender.setFiles([...sender.files(), ...added])} class="flex-1">
      {/* One list for each session the shell shows, made as it comes to show and gone as another does: a switch builds the
          transcript's rows and keeps everything around them (the composer, the tracker, the dock). */}
      <Each of={started() && owedPlace() === undefined ? [key()] : []}>
        {(session) => {
          const here = session();
          const mine = untracked(scope);
          // Where the reader left this session, if the row is held; the list opens there (`position.ts`).
          const { resume, end } = position.start();
          cleanup(() => {
            end();
            if (made()?.key === here) made.set(undefined);
          });
          return (
          <ToolScope.Provider value={mine}>
            {/* Turns keep their objects while unchanged (`turnsOf`) and are matched by key, so an update reaches only the
                rows that changed; NSH keeps the rows on screen in place as turns come in above them (an older page)
                while the newest grows below, with no change fed in steps. */}
            {/* At the end, it stays at the end as the content grows. Only what a turn brings (a card, a chart landing in a
                live reply) is followed by an animated scroll: a layout that changes the rows' heights at rest (the pane
                narrowing as the sidebar slides in, its lines breaking anew each frame) keeps the end where it is, at
                once, or the transcript would drift for a third of a second after each change. */}
            <List
              ref={(node) => (made.set({ key: here, node }), position.ref(node, resume))}
              each={key() === here ? drawn() : []}
              keyExtractor={(turn) => turn.key}
              initialScrollAtEnd={!resume}
              initialScrollIndex={resume?.index}
              maintainVisibleContentPosition={{ autoscrollToBottomThreshold: follow, animated: !reduceMotion() && busy() }}
              estimatedItemSize={240}
              onScroll={position.onScroll}
              onViewableItemsChange={position.onViewable}
              onRefresh={window.earlier() ? () => void window.up() : undefined}
              onLoadMoreAtStart={() => settled() && void window.up()}
              loadMoreAtStartThreshold={2}
              header={() => <Earlier window={window} />}
              scrollValue={scrolled}
              scrollEventThrottle={50}
              keyboardDismissMode={conventions.keyboardDismiss}
              contentStyle={{ paddingTop: top, paddingBottom: under(), gap: between }}
              scrollbarInset={{ bottom: floating() ? dock() : 0 }}
              testID="conversation"
              class="flex-1"
            >
              {(turn) => {
                const last = () => turn().key === lastKey();
                const rowScope = { ...mine, rowMessages: () => turn().messages };
                return (
                  <ToolScope.Provider value={rowScope}>
                    <View testID={`turn ${turn().key}`} class={`w-full max-w-(--thread-width) gap-6 self-center rounded-(--radius) px-4 transition-colors ${paced.morph} motion-reduce:transition-none ${flashes.is(turn().key) ? "bg-selected" : "bg-transparent"}`}>
                      <Contained what="This turn">
                        <If when={turn().messages[0]?.role === "user" ? turn().messages[0] : undefined}>{(prompt) => <Prompt message={prompt()} />}</If>
                        <If when={wakeOf(turn().messages[0])}>{(wake) => <WakeDivider wake={wake()} />}</If>
                        <TurnReply
                          turn={turn()}
                          live={busy() && last()}
                          waiting={!!info()?.waiting}
                          seconds={last() ? seconds() : 0}
                          modelName={modelName()}
                          onHide={() => position.reveal(turn().key)}
                          onApprove={approve}
                          onLink={followIn}
                        />
                        <If when={!busy() && last() ? chat().error : undefined}>
                          {(error) => <FailedTurn message={error().message} onRetry={retry} retrying={sender.sending()} />}
                        </If>
                        <PendingSteers messages={turn().messages} live={busy() && last()} onInterrupt={interruptible() ? (steer) => props.host.interrupt(props.id, steer) : undefined} onError={sender.fail} />
                      </Contained>
                    </View>
                  </ToolScope.Provider>
                );
              }}
            </List>
          </ToolScope.Provider>
          );
        }}
      </Each>
      <If when={started()}><TopEdge offset={scrolled} /></If>
      {/* The prompt tracker: ticks on the leading edge under a pointer, a scrubber on the trailing one under a finger
          (`position.ts`, `tracker`; Settings → Conversation turns it off). */}
      {/* Mounted as the session changes and fed what it shows once the switch has settled (`tracked`): a switch swaps the
          ticks' data and does not make or drop them, so what it costs does not depend on how many prompts either session has.
          Until then it holds the last session's and is not touched. */}
      <If when={started() && tracker() === "ticks"}>
        <If when={tracked()}>
          {(rail) => (
            <View onLayout={({ bounds }) => pane.set(bounds.size.width)} class="absolute inset-x-0 top-0 flex-row" style={{ bottom: under(), pointerEvents: settled() ? "box-none" : "none" }}>
              <TurnRail entries={rail().entries} current={rail().current} span={rail().span} pending={rail().pending} place={railPlace(pane(), token("thread-width"))} onJump={jumpToSettled} />
            </View>
          )}
        </If>
      </If>
      <If when={started() && tracker() === "scrubber"}>
        <If when={tracked()}>
          {(rail) => (
            <View class="absolute inset-x-0 top-0" style={{ bottom: under(), pointerEvents: settled() ? "box-none" : "none" }}>
              <TurnScrubber entries={rail().entries} current={rail().current} span={rail().span} pending={rail().pending} onJump={jumpToSettled} />
            </View>
          )}
        </If>
      </If>
      {/* Sits above the home indicator, or above the keyboard when it is up. */}
      <View
        onLayout={({ bounds }) => dock.set(bounds.size.height)}
        style={{ pointerEvents: "box-none", paddingBottom: keyboard() || undefined }}
        class={`${keyboard() ? "" : "pb-[env(safe-area-inset-bottom)]"} ${dockPlace()}`}
      >
        <If when={floating()}>
          {/* Behind the composer: from the page's bottom edge to a gap above the dock's top, the gap the list's end keeps
              (`under`), so a line goes soft before it passes under the composer rather than only beside it; it is
              clear there, so the last line at rest stays sharp. */}
          <ProgressiveBlur edge="bottom" class="absolute inset-x-0 bottom-0" style={{ top: -token("pane-inset") }} />
        </If>
        <If when={started() && position.away()}>
          <View class="absolute inset-x-0 bottom-full items-center pb-2" style={{ pointerEvents: "box-none" }}>
            <Button
              accessibilityLabel="Scroll to end"
              onPress={position.toEnd}
              style={material("bar").style}
              class={`${small} flex-row items-center gap-1.5 rounded-full px-3 ${press.give} ${material("bar").class} ${hover("hover:bg-accent")} ${press.fill()} ${focusRing}`}
            >
              <Icon icon={icon.arrowDown} size={iconSize.inline} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground">Scroll to end</Text>
            </Button>
          </View>
        </If>
        <View class={`w-full max-w-(--content-width) gap-2 self-center px-4 ${composerBand()}`}>
          <If when={!cramped() && !started()}>
            <View class="gap-1.5 pb-4">
              <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
              <If when={nameOf(info()?.workspace ?? "")}>{(name) => <Text class="text-center text-sm text-muted-foreground">in {name()}</Text>}</If>
            </View>
          </If>
          <PendingAnnouncer dock={pending} />
          <PendingPanel dock={pending} host={props.host} session={props.id} kind={started() ? "bar" : "card"} />
          {/* The composer stays mounted while a request takes its place: its text, files and mode wait in it. */}
          <View class={pending.replaces() ? "hidden" : ""}>
          <Composer
            tray={
              <>
                <PendingCards dock={pending} host={props.host} session={props.id} />
                <If when={!cramped()}>
                  <TodoCard host={props.host} session={props.id} />
                  <QueueBar host={props.host} session={props.id} busy={busy()} interruptible={interruptible()} onError={sender.fail} />
                </If>
                <If when={sender.notice()}>{(shown) => <TrayNotice notice={shown()} />}</If>
                <StaleCache host={props.host} session={props.id} />
              </>
            }
            draft={sender.draft()}
            onDraft={(text) => setDraft(props.host, props.id, text)}
            session={place()}
            onSend={(intent) => void send(intent)}
            onStop={() => void props.host.stop(props.id)}
            busy={busy()}
            disabled={sender.blocked()}
            history={history()}
            loadEarlierPrompts={props.host.prompts && props.host.prompt && promptScope() ? loadEarlierPrompts : undefined}
            model={{ catalog: catalog(), agent: agent(), model: info()?.model, lockedAgent: busy() ? agent() : undefined, onChange: choose, agentIssues: catalog.picker(), loadModels: catalog.load }}
            effort={agents[agent()].harness.supportsEffort ? {
              value: info()?.effort ?? "provider-default",
              onChange: (effort) => void props.host.setEffort(props.id, effort).catch((error) => sender.fail(messageOf(error))),
            } : undefined}
            nativeOptions={info()?.nativeOptions ?? discoveredOptions()}
            onNativeOption={(id, value) => void props.host.setHarnessOption(props.id, id, value).catch((error) => sender.fail(messageOf(error)))}
            permission={permissionOf(props.host, props.id, info(), info()?.nativeOptions ?? discoveredOptions())}
            docked={started()}
            attachments={{ files: sender.files(), onChange: sender.setFiles }}
            suggestions={suggestionsFor(props.host, agent(), workspace())}
            scrollEdge={list()}
          />
          </View>
        </View>
      </View>
    </AttachmentDrop>
  );
}
