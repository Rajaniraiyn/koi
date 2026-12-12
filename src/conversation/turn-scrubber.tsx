// The prompt tracker under a finger: a thumb on the trailing edge, as iOS's scroll indicator and Android's fast scroller
// are, that comes up while the conversation scrolls and is dragged along the whole session. A prompt's preview follows
// the thumb at its side (its words, its place and its age) and a haptic tick marks each prompt crossed; lifting the
// finger jumps to the prompt it rests on, and the thumb goes where it lands. A tick of the desktop's rail is a few
// points tall, which no finger can pick; the scrubber is the finger's whole height instead.
//
// Where it stands, and why: the trailing edge, the side the platforms' own scrubbers use (a right-handed thumb, an
// indicator drag people already know). The sessions drawer's swipe (rightward) and the panels page's (leftward) are
// horizontal pans anywhere on the page that fail once a drag goes vertical first (`edgeSwipe.failOffsetY`), and the
// thumb's pan is the mirror: it fails once a drag goes sideways first (`failOffsetX`), so a swipe that starts on the
// thumb still opens the panels and a vertical drag on it never moves a page. The thumb is only touchable while it shows
// (it fades a moment after the scroll rests), sits clear of the screen's own edge (Android's back gesture) and is the
// only part of the strip that takes touches: the conversation scrolls under the rest of it.
//
// Motion, all on the UI thread: the finger moves the thumb and the preview 1:1 (`pan` bound to an animated value, the
// preview's place derived from it), the preview grows from the thumb on the structural spring and goes back into it, the
// thumb springs to a prompt's place as the reading moves (and settles where a jump lands), and the thumb's fade is a
// timing. The one thing the UI thread cannot say is which prompt the thumb is over, so the touch handler (JS, but only
// arithmetic and a write when the prompt changes, never a layout) tells the preview's words and the haptic tick. Under
// reduced motion everything lands at once.
import { cleanup, createAnimatedValue, effect, reduceMotion, signal, Text, untracked, View, type GestureResponderEvent, type PanEvent } from "nsh";
import { rightToLeft } from "../ui/space";
import { feedback } from "../ui/feedback";
import { material } from "../ui/material";
import { durations, structural } from "../ui/motion";
import { type RailProps, railSteps, sentWhen } from "./turn-rail";
import { previewOf } from "./prompt-index";

/** The thumb's touch target in points: 44 across and the least a finger takes (`--target` of the touch scale is the same). */
const hitWidth = 44;
const hitHeight = 56;
/** How long the thumb stays after the scroll rests, in milliseconds. */
const linger = 1600;
/** Points from the screen's edge to the preview's: clear of the thumb at its widest (its inset, its width grown under the finger) and a gap. */
const cardInset = 28;
/** What the finger moves before the thumb takes the drag, in points. */
const slop = 4;
/** A sideways drag first (a swipe that opens a page): the thumb lets go of it past this, in points. */
const sideways = 12;

/** The thumb's top for prompt `index` of `count` in a track whose thumb has `range` points to travel. */
export const thumbTop = (index: number, count: number, range: number) => (count < 2 ? 0 : (Math.max(0, Math.min(count - 1, index)) / (count - 1)) * range);
/** The prompt a thumb at `top` is over. */
export const promptAt = (top: number, count: number, range: number) => (range <= 0 || count < 2 ? 0 : Math.round(Math.max(0, Math.min(1, top / range)) * (count - 1)));

export function TurnScrubber(props: RailProps) {
  const track = signal(0);
  const range = () => Math.max(0, track() - hitHeight);
  const shownIndex = () => props.pending ?? props.current;
  const count = () => props.entries.length;

  // The thumb's top is its rest (springs to the reading's place) plus the finger's drag, held in the track.
  const rest = createAnimatedValue(0);
  const drag = createAnimatedValue(0);
  const top = () => rest.add(drag).interpolate({ inputRange: [0, range()], outputRange: [0, range()], extrapolate: "clamp" });
  const fade = createAnimatedValue(0);
  const grown = createAnimatedValue(0);
  const awake = signal(false);
  const scrubbing = signal(false);
  const aimed = signal(0);
  const cardHeight = signal(0);
  const { jump } = railSteps({ count, onJump: (index, glide) => props.onJump(index, glide), current: () => props.current });

  const quiet = reduceMotion;
  const spring = (value: typeof rest, to: number) => (quiet() ? void value.set(to) : void value.spring(to, structural));

  let sleep: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(sleep));
  const wake = () => {
    clearTimeout(sleep);
    awake.set(true);
    if (quiet()) fade.set(1);
    else void fade.timing(1, { duration: durations.quick });
    if (untracked(scrubbing)) return;
    sleep = setTimeout(() => {
      awake.set(false);
      if (quiet()) fade.set(0);
      else void fade.timing(0, { duration: durations.state });
    }, linger);
  };

  // Where the thumb rests, as far as JS knows: the start of a drag.
  let resting = 0;
  let placed = false;
  effect(() => {
    const where = thumbTop(shownIndex(), count(), range());
    if (range() <= 0) return;
    untracked(() => {
      resting = where;
      if (scrubbing()) return;
      if (placed) spring(rest, where);
      else rest.set(where);
      placed = true;
    });
    // The reading moved (a scroll, a step, a jump): the thumb shows where it is.
    void [props.current, props.span?.first];
    untracked(wake);
  });

  let startPage = 0;
  let startTop = 0;
  const overAt = (travel: number) => promptAt(startTop + travel, count(), range());
  const grab = (event: GestureResponderEvent) => {
    startPage = event.pageY;
    startTop = resting;
    clearTimeout(sleep);
  };
  const move = (event: GestureResponderEvent) => {
    if (!untracked(scrubbing)) return;
    const over = overAt(event.pageY - startPage);
    if (over === untracked(aimed)) return;
    aimed.set(over);
    feedback.scrubbed();
  };
  const panStart = () => {
    aimed.set(untracked(shownIndex));
    scrubbing.set(true);
    feedback.pressed();
    spring(grown, 1);
  };
  const panEnd = (event: PanEvent) => {
    scrubbing.set(false);
    spring(grown, 0);
    const to = overAt(event.translation.y);
    // The thumb stays where the finger left it until the reading moves it.
    resting = thumbTop(to, count(), range());
    rest.set(Math.max(0, Math.min(range(), startTop + event.translation.y)));
    drag.set(0);
    if (event.cancelled) return void spring(rest, thumbTop(untracked(shownIndex), count(), range()));
    spring(rest, resting);
    jump(to, false);
    wake();
  };

  // The preview sits beside the thumb, kept inside the track: the thumb's middle, less half its height, held between its ends.
  const cardTop = () => {
    const room = track() - cardHeight();
    if (room <= 0 || cardHeight() <= 0) return top();
    const lead = (cardHeight() - hitHeight) / 2;
    return rest.add(drag).interpolate({ inputRange: [0, lead, lead + room, range()], outputRange: [0, 0, room, room], extrapolate: "clamp" });
  };
  const edge = () => (rightToLeft() ? "left" : "right");
  const material_ = material("popover");
  const entry = () => props.entries[aimed()];

  return (
    <If when={count() >= 2}>
      <View onLayout={({ bounds }) => track.set(bounds.size.height)} class="absolute inset-y-0 w-11" style={{ [edge()]: 0, pointerEvents: "box-none" }}>
        <View
          class="absolute"
          style={{ pointerEvents: "none", [edge()]: cardInset, top: 0, opacity: grown, translate: [0, cardTop()], scale: grown.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }), transformOrigin: rightToLeft() ? "left center" : "right center" }}
        >
          <View
            onLayout={({ bounds }) => cardHeight.set(bounds.size.height)}
            style={material_.style}
            class={`w-64 gap-1 rounded-(--radius) border-(length:--hairline) border-border px-3 py-2 ${material_.class}`}
          >
            <Text class="line-clamp-3 text-sm text-popover-foreground">{previewOf(entry()?.text() ?? "")}</Text>
            <Text class="text-xs text-muted-foreground">{`${aimed() + 1} of ${count()}${sentWhen(entry()) ? ` · ${sentWhen(entry())}` : ""}`}</Text>
          </View>
        </View>
        <View
          role="adjustable"
          accessibilityLabel="Prompts"
          accessibilityValue={{ min: 1, max: count(), now: shownIndex() + 1, text: `Prompt ${shownIndex() + 1} of ${count()}` }}
          accessibilityActions={[{ name: "increment", label: "Next prompt" }, { name: "decrement", label: "Previous prompt" }]}
          onAccessibilityAction={({ actionName }) => jump(shownIndex() + (actionName === "increment" ? 1 : -1), false)}
          onTouchStart={grab}
          onTouchMove={move}
          pan={{ y: drag }}
          panActivation={{ activeOffsetY: slop, failOffsetX: sideways }}
          onPanStart={panStart}
          onPanEnd={panEnd}
          class="absolute items-end justify-center"
          style={{ [edge()]: 0, width: hitWidth, height: hitHeight, opacity: fade, translate: [0, top()], pointerEvents: awake() ? "auto" : "none" }}
        >
          {/* The thumb: a slim pill that widens under the finger. */}
          <View
            class="h-9 w-1 rounded-full bg-muted-foreground"
            style={{ [rightToLeft() ? "marginLeft" : "marginRight"]: 6, scale: [grown.interpolate({ inputRange: [0, 1], outputRange: [1, 2] }), 1], transformOrigin: rightToLeft() ? "left center" : "right center" }}
          />
        </View>
      </View>
    </If>
  );
}
