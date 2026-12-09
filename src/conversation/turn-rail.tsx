// A slim column of ticks, one per prompt (a tick stands for a run of turns when they outnumber what fits); the
// current turn's is longest. Hover previews the prompt, press or wheel jumps, Mod+Alt+Up/Down step from anywhere.
// Motion: a press glides to a near turn; steps by key or wheel land at once (a scrub plays nothing), and the ticks follow
// the pointer without easing, as a scrub wants.
import { computed, signal, Text, View, type WheelEvent } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { onAction } from "../lib/keys";
import { paced } from "../ui/motion";
import { overlay } from "../ui/scale";
import { hover } from "../ui/states";

/** Least room in points a tick keeps (natural is `h-3`, 12) before neighbors share one. */
const leastRoom = 6;
const travel = 48;
const previewLength = 280;

export const previewOf = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > previewLength ? `${flat.slice(0, previewLength - 1).trimEnd()}…` : flat || "Prompt with images";
};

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

/** A tick by how near the reader is: the turn being read, then by its distance from the hovered one (a fisheye): the
 * hovered one, its neighbours, the rest. */
const tickLook = ["w-4 bg-foreground", "w-4 bg-muted-foreground", "w-3 bg-faint", "w-2 bg-faint"];

/** A turn as the rail shows it: its words are read only while a tick shows them, and kept current by the reader. */
export type RailTurn = { key: string; text: () => string };

/** `onJump`'s `glide`: a press may glide there; a step by key or wheel lands at once. */
export function TurnRail(props: { turns: readonly RailTurn[]; current: number; onJump: (index: number, glide: boolean) => void }) {
  const height = signal(0);
  const hovered = signal<number>();
  // The last jump target; until the conversation reports a new current turn, steps continue from it so quick steps do not repeat.
  let aim: { to: number; from: number } | undefined;
  const last = () => props.turns.length - 1;
  const jump = (index: number, glide: boolean) => {
    const to = Math.max(0, Math.min(last(), index));
    aim = { to, from: props.current };
    props.onJump(to, glide);
  };
  const step = (by: number) => {
    if (props.turns.length < 2) return;
    const from = aim?.from === props.current ? aim.to : props.current;
    // Nothing read yet: Down goes to the first turn.
    if (from >= 0) return jump(from + by, false);
    jump(by > 0 ? 0 : last(), false);
  };
  onAction("koi::PreviousMessage", () => step(-1));
  onAction("koi::NextMessage", () => step(1));

  let carried = 0;
  const ticks = () => ticksOf(props.turns.length, height());
  const currentTick = () => ticks().findIndex((tick) => props.current >= tick.first && props.current <= tick.last);
  const turnOf = (tick: { first: number; last: number }) => (props.current >= tick.first && props.current <= tick.last ? props.current : tick.first);

  return (
    <If when={props.turns.length >= 2}>
      <View
        onLayout={({ bounds }) => height.set(bounds.size.height)}
        onWheel={(event) => {
          const next = wheelStep(event, carried);
          carried = next.carried;
          if (next.steps) step(next.steps);
        }}
        onMouseLeave={() => hovered.set(undefined)}
        class={`w-6 self-stretch justify-center px-1 opacity-50 ${hover("hover:opacity-100")} transition-opacity ${paced.quick} motion-reduce:transition-none`}
      >
        <View class="max-h-full">
          {/* By place: a new turn moves every shared tick's range, and the ticks follow it in place instead of being remade. */}
          <Each of={ticks()} key="index">
            {(tick, index) => {
              // A tick reads only its own turn's words: a change of another turn, or a new one, redraws no other tick.
              const turn = computed(() => props.turns[turnOf(tick())]);
              const preview = computed(() => previewOf(turn()?.text() ?? ""));
              const current = () => index() === currentTick();
              // Distance from the hovered tick; neighbors lengthen like a fisheye.
              const near = () => {
                const at = hovered();
                return at === undefined ? Infinity : Math.abs(at - index());
              };
              const more = () => tick().last - tick().first;
              return (
                <Button
                  accessibilityLabel={`Jump to prompt ${turnOf(tick()) + 1}: ${preview()}`}
                  accessibilityState={{ selected: current() }}
                  onPress={() => jump(turnOf(tick()), true)}
                  onMouseEnter={() => hovered.set(index())}
                  tooltip={
                    <Tooltip placement="right" delay={150} offset={overlay.clear} class="max-w-72 gap-1 rounded-(--radius-control) border-(length:--hairline) border-border bg-popover px-2.5 py-1.5 shadow-sm">
                      <Text class="line-clamp-4 text-xs text-popover-foreground">{preview()}</Text>
                      <If when={more()}>
                        <Text class="text-xs text-faint">{`and ${more()} more ${more() === 1 ? "prompt" : "prompts"}`}</Text>
                      </If>
                    </Tooltip>
                  }
                  class="h-3 min-h-0 shrink justify-center"
                >
                  <View class={`h-0.5 rounded-full ${tickLook[current() ? 0 : 1 + Math.min(near(), 2)]}`} />
                </Button>
              );
            }}
          </Each>
        </View>
      </View>
    </If>
  );
}
