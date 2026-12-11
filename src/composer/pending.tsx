// What waits on the user, always in reach: a tool's approval, an agent's question, from the main agent or any subagent
// of the session, as one queue (`conversation/pending.ts`, oldest first). The transcript keeps each as a read-only record
// that says "Answer below" (`conversation/answer-below.tsx`); this is where it is answered. Two presentations, one
// setting (`pending-mode.ts`):
// - Pinned: the front item is a card in the composer's tray (`TrayCard`, so it is made as the tray's other cards are),
//   the items behind it peeking out over its top as edges, with their count in its header. The composer under it stays
//   usable.
// - Replace: the front item takes the composer's place. The composer is one instance that stays mounted, hidden
//   (`display: none`), so its text, attachments and mode wait untouched; it comes back when nothing is pending.
// Each axis it adapts to:
// - Space: a short room (a phone on its side) cap the card's height and scrolls inside it (approvals keep their actions
//   in reach; a question's Skip and Send too), draws no edges (the count says it), and the tray there stacks it as a deck
//   with its other cards. Narrow, the card's actions wrap (`ActionRow`'s and `Toolbar`'s rows).
// - Input: targets are the controls' own (a finger's `row`, a pointer's compact one). A keyboard user lands on the front
//   card's header (a stop of Tab) when the composer does not hold the focus (a person typing is not interrupted), and
//   Mod+Return and Escape answer an approval as ever; the focus returns to the prompt when nothing waits.
// - Screen readers: a live region says each new item and who raised it; every card is a named group.
// Motion: the next card moves forward from where it stood behind (a spring, `structural`, on the UI thread), as a glide
// does; at once under reduced motion, from the keyboard, and where the tray's own changes land at once.
import { Scroll, Text, View, type ViewRef, computed, createMotion, effect, signal, untracked, windowSize, cleanup } from "nsh";
import type { Host } from "../host";
import { approvalOf } from "../harness/approval";
import { ApprovalBar } from "../conversation/approval";
import { type PendingItem, pendingQueue, registerPending } from "../conversation/pending";
import { QuestionForm } from "../conversation/question";
import { ToolScope, workspaceIn } from "../conversation/scope";
import { look } from "../conversation/tool-views";
import { composerHasFocus, focusComposer } from "../lib/focus";
import { keyed } from "../lib/input";
import { Icon } from "../ui/glyph";
import { type MaterialKind, Surface } from "../ui/material";
import { deck, glides, structural } from "../ui/motion";
import { iconSize } from "../ui/scale";
import { room } from "../ui/space";
import { focusRing } from "../ui/states";
import { type } from "../ui/type";
import * as icon from "../ui/icon";
import { pendingMode } from "./pending-mode";
import { TrayCard } from "./tray";

/** The session's queue and what presents it. */
export type Dock = ReturnType<typeof pendingDock>;

/** What a request says it is, for a card's header and a screen reader. */
const kindWord = (item: PendingItem) => (item.kind === "approval" ? "Needs approval" : "Question");
const sourceOf = (item: PendingItem) => (item.from ? `Subagent ${item.from}` : "Main agent");

/**
 * The session's queue and its focus: one per conversation, shared by the card in the tray (`PendingCards`), the panel that
 * replaces the composer (`PendingPanel`) and the live region (`PendingAnnouncer`), so the mode switches what shows and
 * nothing else.
 */
export function pendingDock(props: { host: Host; session: string }) {
  const items = pendingQueue(() => props.host, () => props.session);
  const front = computed(() => items()[0]);
  const frontKey = computed(() => front()?.key);
  const more = computed(() => Math.max(0, items().length - 1));
  const said = signal("");
  let header: ViewRef | undefined;
  // The dock follows the session shown (`session` changes): what it held of the one before is not this one's. The items there as
  // the dock is made, or as it moves to another session, are its content, not news; each one after it is said.
  const known = new Set<string>();
  let settled = false;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let had = false;
  let place: string | undefined;
  cleanup(() => clearTimeout(settling));
  const land = () => setTimeout(() => header?.focus());
  // The queue's own order is oldest first; the new ones are those no earlier read held.
  effect(() => {
    const now = items();
    const here = `${props.host.id}\n${props.session}`;
    untracked(() => {
      if (here !== place) {
        place = here;
        known.clear();
        settled = false;
        said.set("");
        clearTimeout(settling);
        settling = setTimeout(() => (settled = true), 0);
      }
      const fresh = now.filter((item) => !known.has(item.key));
      fresh.forEach((item) => known.add(item.key));
      const newest = fresh.at(-1);
      if (settled && newest) said.set(`${kindWord(newest)}: ${sourceOf(newest)}${now.length > 1 ? `, ${now.length} waiting` : ""}`);
    });
  });
  // A card comes forward: a keyboard user lands on it, unless the prompt holds the focus (typing is not interrupted).
  // Nothing left: the prompt gets the focus back, as an answered approval always gave it. Showing another session's queue
  // (or none) is neither: the prompt keeps what it had.
  let seen: string | undefined;
  effect(() => {
    const key = frontKey();
    const here = `${props.host.id}\n${props.session}`;
    untracked(() => {
      if (here !== seen) {
        seen = here;
        had = false;
      }
      if (key !== undefined) {
        if (keyed() && !composerHasFocus()) land();
      } else if (had) setTimeout(focusComposer);
      had = key !== undefined;
    });
  });
  cleanup(registerPending(() => header?.focus()));
  return {
    items,
    front,
    more,
    said,
    /** An approval answered: the prompt gets the focus back at once, while the answering button still has it (it goes with
     * the card, and a focus lost then is the platform's to hand on); not while another request waits, and not where the
     * prompt is hidden (the dock gives it back when it is shown, below). */
    afterAnswer: () => {
      if (untracked(items).length <= 1 && pendingMode() !== "replace") focusComposer();
    },
    /** The front card's header takes the focus: a stop of Tab, where a keyboard user lands. */
    header: (node: ViewRef) => (header = node),
    /** Whether this presentation of the mode is the one showing. */
    shows: (mode: "pinned" | "replace") => items().length > 0 && pendingMode() === mode,
    /** The composer's place is the dock's: the composer stands aside, mounted. */
    replaces: computed(() => items().length > 0 && pendingMode() === "replace"),
  };
}

/** The card's height cap: a share of the window's, so a short room's card scrolls inside rather than covering the page. */
function capped() {
  const space = room();
  return () => Math.max(120, Math.round(windowSize().height * (space().height === "compact" ? 0.4 : 0.45)));
}

/** What an approval asks: the call in words, why, and its detail (a command, a diff), scrolling inside the cap. */
function Approval(props: { item: Extract<PendingItem, { kind: "approval" }>; host: Host; session: string; afterAnswer: () => void }) {
  const part = () => props.item.part;
  const cap = capped();
  const shown = computed(() => look(part(), workspaceIn({ host: props.host, session: props.session })));
  return (
    <View class="gap-2">
      <Scroll class="shrink" style={{ maxHeight: cap() }}>
        <View class="gap-1 px-1">
          <Text class={`${type.body} text-foreground ${part().type === "tool-bash" ? "font-mono" : ""}`}>{shown().title}</Text>
          <If when={part().approval.requestReason}>{(why) => <Text class={`${type.meta} text-muted-foreground`}>{why()}</Text>}</If>
          <If when={shown().detail}>{(detail) => <View class="pt-1">{detail()}</View>}</If>
        </View>
      </Scroll>
      <ApprovalBar id={props.item.id} onApprove={(id, decision) => void props.host.approve(props.session, id, decision)} approval={approvalOf(part().approval.descriptor)} afterAnswer={props.afterAnswer} />
    </View>
  );
}

/**
 * The front item: who raised it and what it is, how many wait behind, then what to answer. Keyed by the item, so the next
 * one is a new body: it moves forward from behind, where it stood, once the one before it is answered (`advance`).
 */
function PendingBody(props: { item: PendingItem; dock: Dock; host: Host; session: string; advance: boolean }) {
  const motion = createMotion({ initial: props.advance ? { opacity: 0 } : undefined });
  let entered = false;
  // From where a card behind stands (lifted and smaller, `deck`), onto the spring; at once where a glide does not run.
  const enter = () => {
    if (entered || !props.advance) return;
    entered = true;
    if (!glides({ streaming: true })) return motion.opacity.set(1);
    motion.translateY.set(-deck.peek);
    motion.scale.set(1 - deck.shrink);
    void motion.play({ keyframes: { opacity: [1], translateY: [0], scale: [1] }, spring: structural });
  };
  // Who raised it is part of what it says: a subagent's request is not the main agent's.
  const label = () => `${kindWord(props.item)}, ${sourceOf(props.item)}`;
  return (
    <View role="group" accessibilityLabel={label()} onLayout={enter} class="gap-2 p-2" style={{ ...motion.style, transformOrigin: "top" }}>
      <View
        ref={props.dock.header}
        focusable
        accessibilityLabel={`${label()}${props.dock.more() ? `, ${props.dock.more()} more waiting` : ""}`}
        class={`min-h-(--control-xs) flex-row items-center gap-2 rounded-(--radius-control) px-1 ${focusRing}`}
      >
        <Icon icon={props.item.kind === "approval" ? icon.alert : icon.question} size={iconSize.inline} class="text-warn" />
        <Text class={`shrink-0 ${type.meta} font-medium text-foreground`}>{kindWord(props.item)}</Text>
        <Text class={`min-w-0 flex-1 ${type.meta} text-muted-foreground line-clamp-1`}>{sourceOf(props.item)}</Text>
        <If when={props.dock.more()}>{(count) => <Text class={`shrink-0 ${type.meta} text-muted-foreground tabular-nums`}>{`${count()} more`}</Text>}</If>
      </View>
      <ToolScope.Provider value={{ host: props.host, session: props.session }}>
        <If when={props.item.kind === "approval" ? props.item : undefined} else={<Asked item={props.item} />}>
          {(approval) => <Approval item={approval()} host={props.host} session={props.session} afterAnswer={props.dock.afterAnswer} />}
        </If>
      </ToolScope.Provider>
    </View>
  );
}

function Asked(props: { item: PendingItem }) {
  const cap = capped();
  const question = () => (props.item.kind === "question" ? props.item : undefined);
  return <If when={question()}>{(asked) => <QuestionForm id={asked().id} state={asked().state} docked cap={cap()} />}</If>;
}

/** The front item, remounted as it changes; the first one of a run of requests arrives with its card, the rest advance. */
function Front(props: { dock: Dock; host: Host; session: string }) {
  let shown = false;
  effect(() => {
    if (!props.dock.front()) shown = false;
  });
  const fronts = () => {
    const front = props.dock.front();
    return front ? [front] : [];
  };
  return (
    <Each of={fronts()} key={(item) => item.key}>
      {(item) => {
        const advance = shown;
        shown = true;
        return <PendingBody item={item()} dock={props.dock} host={props.host} session={props.session} advance={advance} />;
      }}
    </Each>
  );
}

/** Pinned: the queue's front card in the composer's tray, the rest peeking out behind it. */
export function PendingCards(props: { dock: Dock; host: Host; session: string }) {
  return (
    <If when={props.dock.shows("pinned")}>
      <TrayCard label="Needs your answer" urgent behind={props.dock.more()}>
        <Front dock={props.dock} host={props.host} session={props.session} />
      </TrayCard>
    </If>
  );
}

/** Replace: the front item in the composer's place, made of the composer's material and as wide as it is. */
export function PendingPanel(props: { dock: Dock; host: Host; session: string; kind: MaterialKind }) {
  return (
    <If when={props.dock.shows("replace")}>
      <Surface kind={props.kind} accessibilityLabel="Needs your answer" class="overflow-hidden rounded-(--radius-pane)" style={{ borderCurve: "continuous" }}>
        <Front dock={props.dock} host={props.host} session={props.session} />
      </Surface>
    </If>
  );
}

/** Says each new request and who raised it, from a region that is always there (one that appears with its text is not heard). */
export function PendingAnnouncer(props: { dock: Dock }) {
  return (
    <View accessibilityLiveRegion="polite" class="absolute h-px w-px overflow-hidden">
      <Text>{props.dock.said()}</Text>
    </View>
  );
}
