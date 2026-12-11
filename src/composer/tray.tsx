// The composer's tray: cards stacked on the composer's top edge, as one tab growing out of it. What goes where:
// - The tray: what the next prompt acts on or waits behind, and the actions that change it. The run's plan (the steer
//   that a prompt sends lands on it), prompts queued behind the turn, a send that failed, the machine's connection,
//   an agent that cannot start, the suggestion to compact a stale cache.
// - A toast (`ui/toast.tsx`, `notify`): the passing result of an action, read once: a copy, an export, a compaction
//   that failed in the background.
// - A row in the transcript: what happened in the conversation and stays in its history: prompts, replies, tools,
//   an approval or a question the agent asked about one of its calls (they stand on that call's row, and stay as its
//   answer), a wake, a steer sent mid-turn.
// - A banner or the header: the state of the whole session or app, which no prompt changes: a mirror's link, a session
//   that is offline.
// - A sheet or a dialog: a decision that blocks everything until it is made.
//
// Shape: one stack of cards on the composer's top edge, made of the composer's material, every card with square corners
// and no bottom edge; a card's top edge is the hairline between it and the card above, and the composer's own top edge
// is the last card's bottom one. The first card rounds its top corners. What else the stack is follows the room, each
// difference keyed to one axis:
// - Width (the composer's own, `Composer`'s `compact`): with room, an inset tab, the composer's width less its corner
//   radius on each side so its sides stand inside the composer's corners, its top a pane's radius (a short notice never
//   swells into the pill's round ends). Narrow, a wrap (Dribbble's "AI Input"): the composer's full width and its
//   radius, standing on down behind the composer, which overlaps its lower part (two corner pieces fill the composer's
//   top corners from behind); a notice reads as a muted kind and its title in ink.
// - Height (the nearest room's, `room()`; it wins when both are compact): a short room stacks two or more cards into a
//   deck of that shape, one card's height: the front card in the flow, the others behind it, each lifted a few points
//   and smaller (`motion.deck`), a toggle with the count at its trailing end. A waiting or failing card is in front,
//   else the newest. It fans into the plain stack for a hover (a mouse, a pen over the glass), a press or tap anywhere
//   on it or its toggle (a finger, a pen, a mouse that clicks), or the keyboard's focus reaching a card's action; Escape
//   or a press outside stacks it again, and a hover's fan stacks as the pointer leaves. Every card stays in the
//   accessibility tree in its order, behind or not, and the tray says each new card in a live region.
//
// Motion: a card comes up from behind the composer (the tray clips at the composer's top edge, and the composer draws
// over it), and the cards above make way on the structural spring. A card leaves at once and the stack settles down on
// the same spring. The deck fans and stacks the same way: the frames on the structural spring (a layout animation of
// the tray), each card's lift and size on it too (its motion, from where it is, so a fan reverses mid-way). Reduced
// motion: each lands at once; while a conversation streams, or for a keystroke's change, the stack and the deck land
// at once and only the card's rise (a transform) plays.
import { type Accessor, cleanup, computed, context, createMotion, effect, keymap, signal, Text, untracked, View, type ViewRef } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button } from "../ui/button";
import { type MaterialKind, material, Surface } from "../ui/material";
import { deck as stacking, glides, structural, structuralMove } from "../ui/motion";
import { iconSize } from "../ui/scale";
import { room } from "../ui/space";
import { Spinner } from "../ui/spinner";
import { type } from "../ui/type";
import { ActionRow } from "../ui/action-row";
import { hovering, keyed } from "../lib/input";
import { onAnyPress } from "../upstream/press-outside";
import * as icon from "../ui/icon";

/** One thing the next prompt waits on or should know, with what can be done about it. `waiting`: the prompt will go once
 * it can. `kind`: the word a narrow tray reads before the text, muted (by its tone without one). */
export type Notice = { text: string; tone?: "error" | "waiting"; kind?: string; actions?: { label: string; onPress: () => void }[] };

/** The tray's shape by the composer's width: an inset tab, or a wrap behind a narrow composer. */
type Shape = "tab" | "wrap";

type Tray = {
  /** The composer's material, so the tab is made of what the composer is. */
  readonly kind: MaterialKind;
  readonly shape: Shape;
  /** Stacked as a deck (a short room, two cards or more): what each card keeps clear at its end for the deck's toggle. */
  readonly reserve: number;
  /** A stacked deck, not fanned: every card shows its top, so each rounds it. */
  readonly stacked: boolean;
  /** The top of the front card in a stacked deck, under the edges of the cards behind it. */
  readonly peeks: number;
  /** Whether the stack's last change glides (`glides`, read as it began): the cards' own moves follow it. */
  readonly gliding: boolean;
  /** A card arrived: what it says and whether it waits or failed. It learns how deep in the deck it stands (0: in the
   * flow) and leaves with `leave`. `above`: how many edges of cards behind it it draws over its own top, which the tray
   * keeps room for. */
  join(card: { label: () => string; urgent: () => boolean; above?: () => number }): { depth: Accessor<number>; leave: () => void };
  /** The keyboard's focus came into a card. */
  focused(): void;
};

/** Outside a tray (a preview of one card), a card is the in-flow card's material, in the flow, and nothing settles. */
const TrayContext = context<Tray>({
  kind: "card",
  shape: "tab",
  reserve: 0,
  stacked: false,
  peeks: 0,
  gliding: false,
  join: () => ({ depth: () => 0, leave: () => {} }),
  focused: () => {},
});

/** What fanned the deck: a hover stacks it as the pointer leaves, the focus as it leaves; a press stays until Escape, a
 * press outside or the toggle. */
type Opener = "hover" | "press" | "focus";

/**
 * The stack over the composer. `radius`: the composer's corner radius. `compact`: the composer is narrow (it rests as a
 * pill): the tray wraps it rather than standing inside its corners.
 */
export function ComposerTray(props: { kind: MaterialKind; radius: number; compact: boolean; children?: JSX.Element }) {
  const space = room();
  const shape = (): Shape => (props.compact ? "wrap" : "tab");
  type Entry = { order: number; label: () => string; urgent: () => boolean; above?: () => number };
  const cards = signal<readonly Entry[]>([]);
  let arrivals = 0;
  // The cards there as the tray is made are its content, not news; each one after it is said.
  let settled = false;
  const settling = setTimeout(() => (settled = true), 0);
  cleanup(() => clearTimeout(settling));
  const said = signal("");

  // Height axis: a short room stacks the cards, two or more of them.
  const deck = computed(() => space().height === "compact" && cards().length > 1);
  const opener = signal<Opener>();
  const fanned = () => deck() && opener() !== undefined;
  const stacked = () => deck() && opener() === undefined;
  // A card that waits or failed stands in front, then the newest.
  const front = computed(() => [...cards()].sort((one, other) => Number(other.urgent()) - Number(one.urgent()) || other.order - one.order));
  // Room over the first card for the edges of what waits behind it (`TrayCard`'s `behind`), beside the deck's own.
  const edges = computed(() => cards().reduce((most, card) => Math.max(most, card.above?.() ?? 0), 0));
  const peeks = () => (stacked() ? Math.min(cards().length - 1, stacking.shown) * stacking.peek : edges() * stacking.peek);
  const toggleWidth = signal(0);

  let tray: ViewRef | undefined;
  let toggle: ViewRef | undefined;
  let gliding = false;
  // Every change of the stack's frames is one layout animation of the tray, which carries into the transcript it
  // resizes: not while a conversation streams (the growing rows would spring with it) nor for a keystroke's change, as a
  // glide (`glides`).
  const change = (apply: () => void) => {
    gliding = glides();
    if (gliding) tray?.animateLayout(structuralMove);
    apply();
  };
  const open = (by: Opener) => {
    if (!untracked(deck)) return;
    if (untracked(opener) === undefined) change(() => opener.set(by));
    // A press on a deck a hover fanned keeps it fanned once the pointer leaves.
    else if (by === "press") opener.set(by);
  };
  const close = () => untracked(opener) !== undefined && change(() => opener.set(undefined));
  // One card left: no deck, so nothing to fan when a second comes.
  effect(() => {
    if (!deck()) untracked(() => opener.set(undefined));
  });

  // Stacked by its toggle under a resting pointer: it stays stacked until the pointer leaves, rather than fanning again.
  let hoverHeld = false;
  let over = false;
  let focusInside = false;
  // Kept fanned (a press, the focus) rather than only while a pointer rests on it: the toggle stacks it.
  const kept = () => opener() === "press" || opener() === "focus";
  // A mouse reaching the toggle fanned the deck on the way: its press keeps it so; a press on a kept deck stacks it.
  const flip = () => {
    if (!untracked(kept)) return open("press");
    hoverHeld = hovering();
    close();
  };
  effect(() => {
    if (!fanned()) return;
    return keymap.bind("escape", () => {
      const inside = focusInside;
      close();
      // The focus was on a card that now stands behind: it goes to the toggle, in front.
      if (inside) toggle?.focus();
    }, { when: "always" });
  });
  // A press outside the tray stacks it. The root and the tray hear the same press in one dispatch, in an order each
  // platform picks, so the root's listener looks for the tray's mark once the dispatch is over.
  let pressedInside = false;
  cleanup(onAnyPress(() => {
    setTimeout(() => {
      if (!pressedInside && untracked(fanned)) close();
      pressedInside = false;
    }, 0);
  }));

  const value: Tray = {
    get kind() {
      return props.kind;
    },
    get shape() {
      return shape();
    },
    get reserve() {
      return deck() ? toggleWidth() + 4 : 0;
    },
    get stacked() {
      return stacked();
    },
    get peeks() {
      return peeks();
    },
    get gliding() {
      return gliding;
    },
    join(card) {
      const entry: Entry = { order: arrivals++, ...card };
      change(() => cards.update((all) => [...all, entry]));
      if (settled) said.set(untracked(card.label));
      return {
        depth: () => (stacked() ? Math.max(0, front().indexOf(entry)) : 0),
        leave: () => {
          change(() => cards.update((all) => all.filter((one) => one !== entry)));
          // What it said goes with it: a card that went is no news to find.
          if (untracked(said) === untracked(card.label)) said.set("");
        },
      };
    },
    focused: () => keyed() && open("focus"),
  };
  const wraps = () => shape() === "wrap" && cards().length > 0;
  return (
    <TrayContext.Provider value={value}>
      <View
        style={{ marginBottom: wraps() ? -props.radius : 0 }}
        onTouchStartCapture={() => (pressedInside = true)}
        // The root hears the move after the tray (`hovering`, which a stray hover on a phone does not set): the tray asks
        // once it has.
        onMouseEnter={() => {
          over = true;
          setTimeout(() => over && hovering() && !hoverHeld && open("hover"), 0);
        }}
        onMouseLeave={() => {
          over = false;
          hoverHeld = false;
          if (untracked(opener) === "hover") close();
        }}
      >
        <View
          ref={(node) => (tray = node)}
          class="overflow-hidden"
          style={{ marginHorizontal: shape() === "wrap" ? 0 : props.radius, paddingTop: peeks() }}
          // A press or tap anywhere on a stacked deck fans it; the cards' own controls take theirs.
          focusable={false}
          onPress={() => untracked(stacked) && open("press")}
          onFocusIn={() => (focusInside = true)}
          onFocusOut={() => {
            focusInside = false;
            if (untracked(opener) === "focus") close();
          }}
        >
          {props.children}
          <If when={deck()}>
            <View class="absolute end-1.5 bottom-1.5" style={{ zIndex: stacking.shown + 2 }} onLayout={({ bounds }) => toggleWidth.set(bounds.size.width)}>
              <Button
                ref={(node) => (toggle = node)}
                label={`${cards().length}`}
                icon={icon.stack}
                size="chip"
                variant="ghost"
                expanded={fanned()}
                accessibilityLabel={kept() ? `Stack the ${cards().length} cards` : `Show all ${cards().length} cards`}
                onPress={flip}
              />
            </View>
          </If>
        </View>
        {/* The wrap stands on behind the composer's top corners, which round away from it. */}
        <If when={wraps()}>
          <View style={{ height: props.radius }}>
            <Surface kind={props.kind} class="absolute top-0 bottom-0 left-0 rounded-none border-t-0 border-r-0 border-b-0" style={{ width: props.radius }} />
            <Surface kind={props.kind} class="absolute top-0 right-0 bottom-0 rounded-none border-t-0 border-b-0 border-l-0" style={{ width: props.radius }} />
          </View>
        </If>
        <View accessibilityLiveRegion="polite" class="absolute h-px w-px overflow-hidden">
          <Text>{said()}</Text>
        </View>
      </View>
    </TrayContext.Provider>
  );
}

/** The top corners each shape rounds, written out whole. */
const tops = {
  tab: { first: "first:rounded-t-(--radius-pane)", all: "rounded-t-(--radius-pane)" },
  wrap: { first: "first:rounded-t-(--radius-pill)", all: "rounded-t-(--radius-pill)" },
} as const;

/** How far each edge behind a card stands in from its sides, in points. */
const edgeInset = 10;

/** One card of the tray. `live`: a screen reader hears what changes in it. `urgent`: it waits or failed, so it stands
 * in front of a deck. `behind`: how many more cards wait behind this one (a stack of requests, one in front): up to
 * `deck.shown` of them peek out over its top as edges, narrower each, none in a deck, which stacks its cards itself. */
export function TrayCard(props: { label: string; live?: boolean; urgent?: boolean; behind?: number; class?: string; children: JSX.Element }) {
  const tray = TrayContext();
  const edges = () => (tray.reserve ? 0 : Math.min(props.behind ?? 0, stacking.shown));
  const card = tray.join({ label: () => props.label, urgent: () => !!props.urgent, above: edges });
  cleanup(card.leave);
  const behind = () => card.depth() > 0;
  // Where it stands: in the flow, or lifted and smaller behind the front card.
  const shown = () => Math.min(card.depth(), stacking.shown);
  const lift = () => -shown() * stacking.peek;
  const size = () => 1 - shown() * stacking.shrink;
  // Clear until it is laid out, then up from its own height below, where the composer hides it. A spring starts from
  // where each channel is (its first keyframe belongs to `enter` alone), so the card is put there first, in the same
  // turn it shows (nsh #5428).
  const motion = createMotion({ initial: { opacity: 0 } });
  const glide = (y: number, scale: number) => void motion.play({ keyframes: { opacity: [1], translateY: [y], scale: [scale] }, spring: structural });
  let entered = false;
  const enter = (height: number) => {
    if (entered) return;
    entered = true;
    motion.translateY.set(height);
    motion.scale.set(size());
    glide(lift(), size());
  };
  // Fanning and stacking move it on the spring from where it is; at once where the stack's change lands at once.
  effect(() => {
    const y = lift();
    const scale = size();
    if (!entered) return;
    if (tray.gliding) glide(y, scale);
    else {
      motion.opacity.set(1);
      motion.translateY.set(y);
      motion.scale.set(scale);
    }
  });
  return (
    <Surface
      kind={tray.kind}
      accessibilityLabel={props.label}
      accessibilityLiveRegion={props.live ? "polite" : undefined}
      onLayout={({ bounds }) => enter(bounds.size.height)}
      onFocusIn={() => tray.focused()}
      class={`@container rounded-none border-b-0 ${tray.stacked ? tops[tray.shape].all : tops[tray.shape].first} ${behind() ? "absolute inset-x-0 bottom-0 overflow-hidden" : ""} ${props.class ?? ""}`}
      style={{
        ...motion.style,
        transformOrigin: "top",
        zIndex: tray.reserve ? stacking.shown + 1 - shown() : undefined,
        top: behind() ? tray.peeks : undefined,
        paddingEnd: tray.reserve || undefined,
      }}
    >
      {props.children}
      <Each of={Array.from({ length: edges() }, (_, at) => at + 1)} key={(depth) => depth}>
        {(depth) => (
          <View
            accessibilityElementsHidden
            class={`absolute rounded-t-(--radius-control) rounded-b-none border-b-0 ${material(tray.kind).class}`}
            style={{ ...material(tray.kind).style, pointerEvents: "none", top: -depth() * stacking.peek, height: stacking.peek, left: depth() * edgeInset, right: depth() * edgeInset }}
          />
        )}
      </Each>
    </Surface>
  );
}

const inks = { error: "text-destructive", waiting: "text-muted-foreground", plain: "text-muted-foreground" } as const;
/** The word a wrapped notice reads before its text, by its tone. */
const kinds = { error: "Error", waiting: "Waiting", plain: "Note" } as const;

/** A notice as a card: what it says, and its actions at its end, in a row in a wide tray and a column below the medium
 * width (`ActionRow`). Text and actions are one size, the meta step: a notice is secondary to the prompt under it. The
 * first action is the one it suggests. One inset: the actions stand 6 points from the card's edges, and the text sits
 * where their labels do (the chip's own 8 points of padding further in, its line centred in the chip's height). Wrapped
 * round a narrow composer it reads as the wrap's rows do: its kind, muted, then its text in ink (a failure's in the
 * destructive ink). A notice that waits or failed stands in front of a deck. */
export function TrayNotice(props: { notice: Notice }) {
  const tray = TrayContext();
  const actions = () => props.notice.actions ?? [];
  const tone = () => props.notice.tone ?? "plain";
  const wrapped = () => tray.shape === "wrap";
  return (
    <TrayCard label={props.notice.text} live urgent={tone() !== "plain"}>
      <ActionRow
        class="p-1.5"
        actions={
          actions().length > 0 ? (
            <Each of={actions()} key={(action) => action.label}>
              {(action, index) => <Button label={action().label} onPress={action().onPress} size="chip" variant={index() === 0 ? "secondary" : "ghost"} />}
            </Each>
          ) : undefined
        }
      >
        <View class={`flex-row gap-2 py-1 pl-2 ${wrapped() ? "items-start" : "items-center"}`}>
          <If when={tone() === "waiting"}>
            <Spinner size={iconSize.inline} />
          </If>
          <If when={wrapped()}>
            <Text class={`shrink-0 ${type.meta} text-muted-foreground`}>{props.notice.kind ?? kinds[tone()]}</Text>
          </If>
          <Text class={`shrink ${type.meta} ${wrapped() && tone() !== "error" ? "text-foreground" : inks[tone()]}`}>{props.notice.text}</Text>
        </View>
      </ActionRow>
    </TrayCard>
  );
}
