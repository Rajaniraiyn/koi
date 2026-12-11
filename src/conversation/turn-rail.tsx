// Where it sits is a matter of room (`railPlace`), not of the OS: in a gutter of its own beside the thread where the pane is wider
// than the thread, so it never crowds the words; else over the thread's edge, a surface of its own that appears while the pointer
// rests on the edge strip or the keyboard focus is in it.
// A slim column of ticks, one per prompt of the session (a tick stands for a run of prompts when they outnumber what
// fits, and the pointer's height inside it picks the exact one); the prompt being read is longest and brightest, those on
// screen with it are lit, the rest quiet. Hover previews the prompt (its words, its place and its age), press or wheel
// jumps, Mod+Alt+Up/Down step from anywhere. The prompts are the store's (`prompt-index.ts`), not only the pages held.
// Motion: a press glides to a near prompt; steps by key or wheel land at once (a scrub plays nothing), and the ticks
// follow the pointer without easing, as a scrub wants.
import { computed, signal, Text, View, type WheelEvent } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { onAction } from "../lib/keys";
import { PointerInside } from "../upstream/pointer-inside";
import { display } from "../theme/preferences";
import { paced } from "../ui/motion";
import { material } from "../ui/material";
import { overlay } from "../ui/scale";
import { hover } from "../ui/states";
import { longAge } from "../ui/time";
import { previewOf, type RailEntry } from "./prompt-index";

/** Least room in points a tick keeps (natural is `h-3`, 12) before neighbors share one. */
const leastRoom = 6;
/** A tick at its natural height, in points (`h-3`). */
const naturalTick = 12;
const travel = 48;
/** The rail's width in points (`w-6`): the room a gutter must have for the rail to sit there. */
export const railWidth = 24;
/** Width of the strip at a pane's edge that brings an overlay rail in. */
const edgeStrip = 8;

/** Where the rail sits in a pane `pane` points wide whose thread is at most `thread` wide and centred: `gutter` where the room
 * either side of the thread holds the rail, else `overlay`. */
export const railPlace = (pane: number, thread: number): "gutter" | "overlay" => ((pane - thread) / 2 >= railWidth ? "gutter" : "overlay");
/** The ticks that fit `height`, each a run of turns; none before the rail is measured, where a long session would
 * otherwise make a tick for each of its turns only to merge them a layout later. */
export function ticksOf(count: number, height: number): { first: number; last: number }[] {
  const ticks = Math.min(count, Math.max(2, Math.floor(height / leastRoom)));
  if (height <= 0) return [];
  return Array.from({ length: ticks }, (_, tick) => ({ first: Math.floor((tick * count) / ticks), last: Math.floor(((tick + 1) * count) / ticks) - 1 }));
}

/** Wheel to turn steps (negative is back): a mouse notch is one step; touchpad travel accumulates per `travel` points, the remainder dropped when direction flips. */
export function wheelStep(event: Pick<WheelEvent, "delta" | "deltaMode">, carried: number): { steps: number; carried: number } {
  const { y } = event.delta;
  if (y === 0) return { steps: 0, carried };
  if (event.deltaMode === "lines") return { steps: Math.sign(y) * Math.max(1, Math.round(Math.abs(y) / 3)), carried: 0 };
  const total = (Math.sign(carried) === Math.sign(y) ? carried : 0) + y;
  const steps = Math.trunc(total / travel);
  return { steps: steps || 0, carried: total - steps * travel };
}

/** A tick by how near the reader is: the prompt being read, those on screen with it, then by distance from the hovered
 * tick (a fisheye): the hovered one, its neighbours, the rest. */
const tickLook = ["w-4 bg-foreground", "w-4 bg-muted-foreground", "w-3 bg-faint", "w-2 bg-faint"];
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
  const inside = () => !overlaid() || peeking();
  const hovered = signal<number>();
  // The exact prompt under the pointer inside a shared tick.
  const pointed = signal<number>();
  const shown = () => props.pending ?? props.current;
  const { jump, step } = railSteps({ count: () => props.entries.length, onJump: (index, glide) => props.onJump(index, glide), current: () => props.current });

  let carried = 0;
  const ticks = () => ticksOf(props.entries.length, height());
  const tickHeight = () => Math.min(naturalTick, height() / Math.max(1, ticks().length));
  const currentTick = () => ticks().findIndex((tick) => shown() >= tick.first && shown() <= tick.last);
  const holds = (tick: { first: number; last: number }, index: number | undefined) => index !== undefined && index >= tick.first && index <= tick.last;
  /** The prompt a tick stands for at rest: the one being read there, else its first (what a screen reader names it by). */
  const restOf = (tick: { first: number; last: number }) => (holds(tick, shown()) ? shown() : tick.first);
  /** The prompt a tick shows and a press goes to: the one under the pointer in it, else its resting one. */
  const turnOf = (tick: { first: number; last: number }) => (holds(tick, pointed()) ? pointed() : undefined) ?? restOf(tick);
  /** The prompt at `y` points down a tick: a tick of one is itself. */
  const at = (tick: { first: number; last: number }, y: number) => {
    const count = tick.last - tick.first + 1;
    return tick.first + Math.min(count - 1, Math.max(0, Math.floor((y / tickHeight()) * count)));
  };

  return (
    <If when={props.entries.length >= 2}>
      <>
        {/* Against the pane's edge, over what lies there: the pointer resting on it brings the rail in. */}
        <If when={overlaid() && !peeking()}>
          <View testID="rail-edge" onMouseEnter={() => peeking.set(true)} style={{ width: edgeStrip }} class="absolute inset-y-0 left-0" />
        </If>
        <View
          onLayout={({ bounds }) => height.set(bounds.size.height)}
          onFocusIn={() => peeking.set(true)}
          onFocusOut={() => peeking.set(false)}
          style={{ pointerEvents: inside() ? "auto" : "none", ...(overlaid() ? material("popover").style : {}) }}
          onWheel={(event) => {
            const next = wheelStep(event, carried);
            carried = next.carried;
            if (next.steps) step(next.steps);
          }}
          onMouseLeave={() => (hovered.set(undefined), pointed.set(undefined), peeking.set(false))}
          class={`w-6 self-stretch justify-center px-1 ${overlaid() ? (peeking() ? `opacity-100 rounded-(--radius-control) ${material("popover").class}` : "opacity-0") : `opacity-50 ${hover("hover:opacity-100")}`} transition-opacity ${paced.quick} motion-reduce:transition-none`}
        >
          <View class="max-h-full">
            {/* By place: a new prompt moves every shared tick's range, and the ticks follow it in place instead of being remade. */}
            <Each of={ticks()} key="index">
              {(tick, index) => {
                // A tick reads only its own prompt's words: a change of another prompt, or a new one, redraws no other tick.
                const entry = computed(() => props.entries[turnOf(tick())]);
                const preview = computed(() => previewOf(entry()?.text() ?? ""));
                const current = () => index() === currentTick();
                const lit = () => !!props.span && tick().last >= props.span.first && tick().first <= props.span.last;
                // Distance from the hovered tick; neighbors lengthen like a fisheye.
                const near = () => {
                  const over = hovered();
                  return over === undefined ? Infinity : Math.abs(over - index());
                };
                const more = () => tick().last - tick().first;
                const look = () => (current() ? tickLook[0] : lit() && near() > 1 ? onScreen : tickLook[1 + Math.min(near(), 2)]);
                return (
                  <Button
                    accessibilityLabel={`Jump to prompt ${restOf(tick()) + 1}: ${previewOf(props.entries[restOf(tick())]?.text() ?? "")}`}
                    accessibilityState={{ selected: current() }}
                    // A press goes to the prompt the tick shows: under the pointer in a shared tick.
                    onPress={() => jump(turnOf(tick()), true)}
                    onMouseEnter={() => hovered.set(index())}
                    tooltip={
                      <Tooltip placement="right" delay={150} offset={overlay.clear} class="max-w-72 gap-1 rounded-(--radius-control) border-(length:--hairline) border-border bg-popover px-2.5 py-1.5 shadow-sm">
                        <Text class="line-clamp-4 text-xs text-popover-foreground">{preview()}</Text>
                        <Text class="text-xs text-faint">{`${turnOf(tick()) + 1} of ${props.entries.length}${sentWhen(entry()) ? ` · ${sentWhen(entry())}` : ""}`}</Text>
                        <If when={more() > 0 && !holds(tick(), pointed())}>
                          <Text class="text-xs text-faint">{`and ${more()} more ${more() === 1 ? "prompt" : "prompts"}`}</Text>
                        </If>
                      </Tooltip>
                    }
                    class="h-3 min-h-0 shrink justify-center"
                  >
                    <PointerInside onMove={(event) => pointed.set(at(tick(), event.position.y))}>
                      <View class={`h-0.5 rounded-full ${look()}`} />
                    </PointerInside>
                  </Button>
                );
              }}
            </Each>
          </View>
        </View>
      </>
    </If>
  );
}
