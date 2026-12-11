// Where it sits is a matter of room (`railPlace`), not of the OS: in a gutter of its own beside the thread where the pane is wider
// than the thread, so it never crowds the words; else over the thread's edge, a surface of its own that appears while the pointer
// rests on the edge strip or the keyboard focus is in it.
// One target the height of the track, not a button per tick: the pointer's height in it is a prompt's share of the session
// (prompt `i` of `n` at `i / (n - 1)` down it), so every point of the track picks a prompt, there are no gaps between
// targets, and a long session is as easy to reach as a short one. Marks are drawn on it (one stands for a run of prompts
// when they outnumber what fits): the prompt being read is longest and brightest, those on screen with it are lit, the
// rest quiet, and the ones near the pointer lengthen. The preview (its words, its place and its age) follows the pointer at
// once, with no hover delay; pressing jumps, holding the button and dragging scrubs, the wheel steps, and with the focus on
// it the arrows, Home and End aim and Enter jumps. Mod+Alt+Up/Down step from anywhere. The prompts are the store's
// (`prompt-index.ts`), not only the pages held.
// Motion: a press glides to a near prompt; steps by key or wheel land at once (a scrub plays nothing), and the marks and
// the preview follow the pointer without easing, as a scrub wants.
import { computed, signal, Text, View, type WheelEvent } from "nsh";
import { onAction } from "../lib/keys";
import { display } from "../theme/preferences";
import { paced } from "../ui/motion";
import { material } from "../ui/material";
import { hover } from "../ui/states";
import { longAge } from "../ui/time";
import { previewOf, type RailEntry } from "./prompt-index";

/** Least room in points a mark keeps before neighbours share one. */
const leastRoom = 6;
/** Room per prompt, in points, while the session is short enough for the track to give each that much. */
const spacing = 12;
/** What the target reaches past the track's ends, in points, so the first and last prompts are as easy to hit as the rest. */
const reach = 8;
/** Room kept above and below the track, in points: the preview of an end prompt stays inside the pane. */
const margin = 24;
const travel = 48;
/** The rail's width in points (`w-8`): the room a gutter must have for the rail to sit there. */
export const railWidth = 32;
/** Width of the strip at a pane's edge that brings an overlay rail in. */
const edgeStrip = 8;
/** The preview's width in points (`w-72`) and its gap from the rail. */
const cardGap = 4;

/** Where the rail sits in a pane `pane` points wide whose thread is at most `thread` wide and centred: `gutter` where the room
 * either side of the thread holds the rail, else `overlay`. */
export const railPlace = (pane: number, thread: number): "gutter" | "overlay" => ((pane - thread) / 2 >= railWidth ? "gutter" : "overlay");
/** The marks that fit `height`, each a run of turns; none before the rail is measured, where a long session would
 * otherwise make a mark for each of its turns only to merge them a layout later. */
export function ticksOf(count: number, height: number): { first: number; last: number }[] {
  const ticks = Math.min(count, Math.max(2, Math.floor(height / leastRoom)));
  if (height <= 0) return [];
  return Array.from({ length: ticks }, (_, tick) => ({ first: Math.floor((tick * count) / ticks), last: Math.floor(((tick + 1) * count) / ticks) - 1 }));
}
/** The track's length for `count` prompts in a rail `height` tall: `spacing` a prompt, as much as the rail has at most. */
export const trackOf = (count: number, height: number) => Math.max(0, Math.min((count - 1) * spacing, height - 2 * (margin + reach)));
/** The prompt at `y` points down a track `track` long: the nearest one, the ends held past them. */
export const promptOn = (y: number, count: number, track: number) => (count < 2 || track <= 0 ? 0 : Math.round(Math.max(0, Math.min(1, y / track)) * (count - 1)));
/** Where prompt `index` of `count` stands on a track `track` long. */
export const placeOn = (index: number, count: number, track: number) => (count < 2 ? 0 : (Math.max(0, Math.min(count - 1, index)) / (count - 1)) * track);

/** Wheel to turn steps (negative is back): a mouse notch is one step; touchpad travel accumulates per `travel` points, the remainder dropped when direction flips. */
export function wheelStep(event: Pick<WheelEvent, "delta" | "deltaMode">, carried: number): { steps: number; carried: number } {
  const { y } = event.delta;
  if (y === 0) return { steps: 0, carried };
  if (event.deltaMode === "lines") return { steps: Math.sign(y) * Math.max(1, Math.round(Math.abs(y) / 3)), carried: 0 };
  const total = (Math.sign(carried) === Math.sign(y) ? carried : 0) + y;
  const steps = Math.trunc(total / travel);
  return { steps: steps || 0, carried: total - steps * travel };
}

/** A mark by how near the reader is: the prompt being read, those on screen with it, then by distance from the aimed
 * mark (a fisheye): the aimed one, its neighbours, the rest. */
const markLook = ["w-4 bg-foreground", "w-4 bg-muted-foreground", "w-3 bg-faint", "w-2 bg-faint"];
const onScreen = "w-3 bg-muted-foreground";

/** The prompts a rail has to show a place for: its entries, where the reader is and what is on screen. */
export type RailProps = {
  entries: readonly RailEntry[];
  /** The prompt being read. */
  current: number;
  /** The first and last prompts on screen. */
  span?: { first: number; last: number };
  /** A prompt a jump is bringing in (its page is being read): shown as current meanwhile. */
  pending?: number;
  /** `glide`: a press may glide there; a step by key or wheel lands at once. */
  onJump: (index: number, glide: boolean) => void;
};

/** The moment a prompt was sent, as a preview says it. */
export const sentWhen = (entry: RailEntry | undefined) => (entry?.time && display().times !== "off" ? longAge(entry.time) : "");

/** Steps and jumps shared by the ticks and the scrubber: a step continues from the last target until the conversation reports a new current prompt, so quick steps do not repeat. */
export function railSteps(props: { count: () => number; current: () => number; onJump: RailProps["onJump"] }) {
  let aim: { to: number; from: number } | undefined;
  const last = () => props.count() - 1;
  const jump = (index: number, glide: boolean) => {
    const to = Math.max(0, Math.min(last(), index));
    aim = { to, from: props.current() };
    props.onJump(to, glide);
  };
  const step = (by: number) => {
    if (props.count() < 2) return;
    const from = aim?.from === props.current() ? aim.to : props.current();
    // Nothing read yet: Down goes to the first prompt.
    if (from >= 0) return jump(from + by, false);
    jump(by > 0 ? 0 : last(), false);
  };
  onAction("koi::PreviousMessage", () => step(-1));
  onAction("koi::NextMessage", () => step(1));
  return { jump, step };
}

export function TurnRail(props: RailProps & { place?: "gutter" | "overlay" }) {
  const height = signal(0);
  const overlaid = () => props.place === "overlay";
  // An overlay rail comes in while the pointer rests on the pane's edge or the focus is in it, and goes when both leave.
  const peeking = signal(false);
  const focused = signal(false);
  const inside = () => !overlaid() || peeking();
  const count = () => props.entries.length;
  const track = () => trackOf(count(), height());
  /** The target's top in the rail: the track centred, less its reach. */
  const top = () => Math.max(0, (height() - track()) / 2 - reach);
  // The prompt the pointer (or the keys, with the focus on the rail) aims at: its preview shows, a press goes there.
  const aimed = signal<number>();
  const shown = () => props.pending ?? props.current;
  const { jump, step } = railSteps({ count, onJump: (index, glide) => props.onJump(index, glide), current: () => props.current });

  let carried = 0;
  // Set by a move with the button down: its release jumps, as a press that did not move does.
  let scrubbed = false;
  const marks = () => ticksOf(count(), track() + 1);
  const markOf = (index: number | undefined) => (index === undefined ? -1 : marks().findIndex((mark) => index >= mark.first && index <= mark.last));
  const at = (y: number) => promptOn(y - reach, count(), track());
  const aim = (to: number) => aimed.set(Math.max(0, Math.min(count() - 1, to)));
  const entry = computed(() => {
    const index = aimed();
    return index === undefined ? undefined : props.entries[index];
  });
  const cardHeight = signal(0);
  /** The preview's top in the rail: beside its prompt's place, kept inside the rail. */
  const cardTop = () => {
    const index = aimed() ?? 0;
    const middle = top() + reach + placeOn(index, count(), track());
    return Math.max(0, Math.min(height() - cardHeight(), middle - cardHeight() / 2));
  };
  const keys: Record<string, () => void> = {
    ArrowUp: () => aim((aimed() ?? shown()) - 1),
    ArrowDown: () => aim((aimed() ?? shown()) + 1),
    Home: () => aim(0),
    End: () => aim(count() - 1),
    Enter: () => jump(aimed() ?? shown(), true),
    " ": () => jump(aimed() ?? shown(), true),
    Escape: () => aimed.set(undefined),
  };

  return (
    <If when={count() >= 2}>
      <>
        {/* Against the pane's edge, over what lies there: the pointer resting on it brings the rail in. */}
        <If when={overlaid() && !peeking()}>
          <View testID="rail-edge" onMouseEnter={() => peeking.set(true)} style={{ width: edgeStrip }} class="absolute inset-y-0 left-0" />
        </If>
        <View
          onLayout={({ bounds }) => height.set(bounds.size.height)}
          style={{ width: railWidth, pointerEvents: inside() ? "box-none" : "none" }}
          class={`self-stretch ${overlaid() ? (peeking() || focused() ? "opacity-100" : "opacity-0") : aimed() !== undefined || focused() ? "opacity-100" : `opacity-60 ${hover("hover:opacity-100")}`} transition-opacity ${paced.quick} motion-reduce:transition-none`}
        >
          <View
            testID="prompt-rail"
            role="adjustable"
            accessibilityLabel="Prompt rail"
            accessibilityValue={{ min: 1, max: count(), now: shown() + 1, text: `Prompt ${shown() + 1} of ${count()}: ${previewOf(props.entries[shown()]?.text() ?? "")}` }}
            accessibilityActions={[{ name: "increment", label: "Next prompt" }, { name: "decrement", label: "Previous prompt" }]}
            onAccessibilityAction={({ actionName }) => jump(shown() + (actionName === "increment" ? 1 : -1), false)}
            focusable
            captureKeys={["up", "down", "home", "end", "enter", "space", "escape"]}
            onFocusIn={() => (focused.set(true), peeking.set(true))}
            onFocusOut={() => (focused.set(false), aimed.set(undefined), peeking.set(false))}
            onKeyDown={(event) => keys[event.key]?.()}
            onMouseMove={(event) => {
              if (event.pressedButton) scrubbed = true;
              aim(at(event.position.y));
            }}
            onMouseLeave={() => {
              aimed.set(undefined);
              scrubbed = false;
              if (!focused()) peeking.set(false);
            }}
            onMouseUp={(event) => {
              if (!scrubbed) return;
              scrubbed = false;
              jump(at(event.position.y), false);
            }}
            // A click goes to the prompt under the pointer; Enter or Space (no pointer) to the one aimed at.
            onPress={(event) => jump(event.clickCount > 0 ? at(event.position.y) : (aimed() ?? shown()), true)}
            onWheel={(event) => {
              const next = wheelStep(event, carried);
              carried = next.carried;
              if (next.steps) step(next.steps);
            }}
            style={{ top: top(), height: track() + 2 * reach, ...(overlaid() ? material("popover").style : {}) }}
            class={`absolute inset-x-0 rounded-(--radius-control) ${overlaid() ? material("popover").class : ""}`}
          >
            {/* By place: a new prompt moves every shared mark's range, and the marks follow it in place instead of being remade. */}
            <Each of={marks()} key="index">
              {(mark, index) => {
                const current = () => index() === markOf(shown());
                const lit = () => !!props.span && mark().last >= props.span.first && mark().first <= props.span.last;
                // Distance from the aimed mark; neighbours lengthen like a fisheye.
                const near = () => {
                  const over = markOf(aimed());
                  return over < 0 ? Infinity : Math.abs(over - index());
                };
                const look = () => (current() ? markLook[0] : lit() && near() > 1 ? onScreen : markLook[1 + Math.min(near(), 2)]);
                const middle = () => Math.round((mark().first + mark().last) / 2);
                return <View style={{ pointerEvents: "none", top: reach + placeOn(middle(), count(), track()) - 1 }} class={`absolute left-2 h-0.5 rounded-full ${look()}`} />;
              }}
            </Each>
          </View>
          {/* Display only: it lies over the thread, and the pointer keeps aiming on the rail under it. */}
          <If when={entry()}>
            {(shownEntry) => (
              <View
                onLayout={({ bounds }) => cardHeight.set(bounds.size.height)}
                style={{ pointerEvents: "none", left: railWidth + cardGap, top: cardTop(), ...material("popover").style }}
                class={`absolute w-72 gap-1 rounded-(--radius-control) border-(length:--hairline) border-border px-2.5 py-1.5 shadow-sm ${material("popover").class}`}
              >
                <Text class="line-clamp-4 text-xs text-popover-foreground">{previewOf(shownEntry().text())}</Text>
                <Text class="text-xs text-faint">{`${(aimed() ?? 0) + 1} of ${count()}${sentWhen(shownEntry()) ? ` · ${sentWhen(shownEntry())}` : ""}`}</Text>
              </View>
            )}
          </If>
        </View>
      </>
    </If>
  );
}
