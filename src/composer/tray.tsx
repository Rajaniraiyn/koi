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
// The shape follows position, never a caller's prop: every card has square corners and no bottom edge, and the first
// card in the tray (`first:`) rounds its top corners with the composer's own radius (the pill's or a pane's), so however
// many stack, the tray reads as one tab of the composer. A notice's text and its actions are the meta step, under the
// prompt's. A card's top edge
// is the hairline between it and the card above; the composer's own top edge is the last card's bottom one. The tray is
// the composer's width less its corner radius on each side, so its sides stand inside the composer's corners.
//
// Motion: a card comes up from behind the composer (the tray clips at the composer's top edge, and the composer draws
// over it), and the cards above make way on the structural spring. A card leaves at once and the stack settles down on
// the same spring. Reduced motion: each lands at once.
import { cleanup, context, createMotion, reduceMotion, Text, View, type ViewRef } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button } from "../ui/button";
import { type MaterialKind, Surface } from "../ui/material";
import { durations, structuralMove } from "../ui/motion";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { type } from "../ui/type";
import { ActionRow } from "../ui/action-row";

/** One thing the next prompt waits on or should know, with what can be done about it. `waiting`: the prompt will go once it can. */
export type Notice = { text: string; tone?: "error" | "waiting"; actions?: { label: string; onPress: () => void }[] };

/** The composer's corner, which the tab's top takes: the pill's in a compact room, a pane's in a wide one. */
export type TrayShape = "pill" | "pane";
/** The first card's top corners, by the composer's shape: the tab rounds as the composer it grows from does. */
const tops: Record<TrayShape, string> = { pill: "first:rounded-t-(--radius-pill)", pane: "first:rounded-t-(--radius-pane)" };

type Tray = {
  /** The composer's material, so the tab is made of what the composer is. */
  readonly kind: MaterialKind;
  /** The composer's corner. */
  readonly shape: TrayShape;
  /** A card came or went: the stack settles to its new height. */
  moved(): void;
};

/** Outside a tray (a preview of one card), a card is the in-flow card's material and nothing settles. */
const TrayContext = context<Tray>({ kind: "card", shape: "pane", moved: () => {} });

/** The stack over the composer. `inset`: the composer's corner radius, so the tray's sides stand inside its corners;
 * `shape`: which corner that is, so the tab's top rounds alike. */
export function ComposerTray(props: { kind: MaterialKind; shape: TrayShape; inset: number; children?: JSX.Element }) {
  let tray: ViewRef | undefined;
  const value: Tray = {
    get kind() {
      return props.kind;
    },
    get shape() {
      return props.shape;
    },
    moved: () => {
      if (!reduceMotion()) tray?.animateLayout(structuralMove);
    },
  };
  return (
    <TrayContext.Provider value={value}>
      <View ref={(node) => (tray = node)} class="overflow-hidden" style={{ marginHorizontal: props.inset }}>
        {props.children}
      </View>
    </TrayContext.Provider>
  );
}

/** One card of the tray. `live`: a screen reader hears what changes in it. */
export function TrayCard(props: { label: string; live?: boolean; class?: string; children: JSX.Element }) {
  const tray = TrayContext();
  tray.moved();
  cleanup(() => tray.moved());
  // Clear until it is laid out, then up from its own height below, where the composer hides it.
  const motion = createMotion({ initial: { opacity: 0 } });
  let entered = false;
  const enter = (height: number) => {
    if (entered) return;
    entered = true;
    void motion.play({ keyframes: { opacity: [1, 1], translateY: [height, 0] }, duration: durations.morph, easing: "easeOut" });
  };
  return (
    <Surface
      kind={tray.kind}
      accessibilityLabel={props.label}
      accessibilityLiveRegion={props.live ? "polite" : undefined}
      onLayout={({ bounds }) => enter(bounds.size.height)}
      class={`@container rounded-none border-b-0 ${tops[tray.shape]} ${props.class ?? ""}`}
      style={motion.style}
    >
      {props.children}
    </Surface>
  );
}

const inks = { error: "text-destructive", waiting: "text-muted-foreground", plain: "text-muted-foreground" } as const;

/** A notice as a card: what it says, and its actions at its end, in a row in a wide tray and a column below the medium
 * width (`ActionRow`). Text and actions are one size, the meta step: a notice is secondary to the prompt under it. The
 * first action is the one it suggests. One inset: the actions stand 6 points from the card's edges, and the text sits
 * where their labels do (the chip's own 8 points of padding further in, its line centred in the chip's height). */
export function TrayNotice(props: { notice: Notice }) {
  const actions = () => props.notice.actions ?? [];
  return (
    <TrayCard label={props.notice.text} live>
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
        <View class="flex-row items-center gap-2 py-1 pl-2">
          <If when={props.notice.tone === "waiting"}>
            <Spinner size={iconSize.inline} />
          </If>
          <Text class={`shrink ${type.meta} ${inks[props.notice.tone ?? "plain"]}`}>{props.notice.text}</Text>
        </View>
      </ActionRow>
    </TrayCard>
  );
}
