// The conversation's turn rail, as T3 Code's timeline minimap: a slim column of
// ticks at the conversation's left, one per prompt the user sent, the turn being
// read drawn longer and stronger. It is quiet (faint) until the pointer comes
// over it. Resting on a tick shows that prompt's first lines in a tooltip, and
// the tooltips read on as the pointer runs down the rail; a press jumps to that
// turn. The wheel over the rail steps a turn per notch (a touchpad's travel, per
// `wheelStep`), and Mod+Alt+Up / Down step from anywhere, the composer
// included. A few turns sit evenly spaced at the rail's middle; more than its
// height holds share ticks, each standing for a run of turns (the run's
// current one, else its first, is what it shows and jumps to). The rail is for a
// pointer: desktops and the web mount it, touch screens do not.
import { reduceMotion, signal, Text, View, type WheelEvent } from "nsh";
import { Tooltip } from "nsh/base";
import { appKey } from "../ui/app-keys";

/** Steps the previous and next turn: Mod+Alt+Up and Mod+Alt+Down. */
export const turnKeys = { previous: "mod+alt+up", next: "mod+alt+down" };

/** The least room, in points, a tick keeps along the rail (its natural room is `h-3`, 12) before neighbors share one. */
const leastRoom = 6;
/** A touchpad's travel, in points, that steps one turn. */
const travel = 48;
/** The preview's length, in characters, before it is cut. */
const previewLength = 280;

/** A prompt as its preview shows it: on one run of lines, cut at `previewLength`. */
export const previewOf = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > previewLength ? `${flat.slice(0, previewLength - 1).trimEnd()}…` : flat || "Prompt with images";
};

/** The runs of turns each tick stands for: one turn each while `count` fit `height`, else as many ticks as fit. */
export function ticksOf(count: number, height: number): { first: number; last: number }[] {
  const fit = height > 0 ? Math.max(2, Math.floor(height / leastRoom)) : count;
  const ticks = Math.min(count, fit);
  return Array.from({ length: ticks }, (_, tick) => ({ first: Math.floor((tick * count) / ticks), last: Math.floor(((tick + 1) * count) / ticks) - 1 }));
}

/**
 * Turns a wheel into steps of a turn, as `timelineMinimapWheel` turns it into scrolling: a mouse wheel's notch is a
 * step; a touchpad's travel adds up, a step each `travel` points, its remainder kept for the next event (and dropped
 * when the direction turns). Returns the steps (negative: back toward the first turn) and the remainder.
 */
export function wheelStep(event: Pick<WheelEvent, "delta" | "deltaMode">, carried: number): { steps: number; carried: number } {
  const { y } = event.delta;
  if (y === 0) return { steps: 0, carried };
  if (event.deltaMode === "lines") return { steps: Math.sign(y) * Math.max(1, Math.round(Math.abs(y) / 3)), carried: 0 };
  const total = (Math.sign(carried) === Math.sign(y) ? carried : 0) + y;
  const steps = Math.trunc(total / travel);
  return { steps: steps || 0, carried: total - steps * travel };
}

export function TurnRail(props: { turns: { key: string; text: string }[]; current: number; onJump: (index: number) => void }) {
  const height = signal(0);
  /** The tick under the pointer. */
  const hovered = signal<number | null>(null);
  /**
   * The turn a jump last asked for, and the current turn then: while the conversation has not reported another current
   * one (it scrolls there), steps go on from the turn asked for, so quick steps do not repeat.
   */
  let aim: { to: number; from: number } | undefined;
  const last = () => props.turns.length - 1;
  const jump = (index: number) => {
    const to = Math.max(0, Math.min(last(), index));
    aim = { to, from: props.current };
    props.onJump(to);
  };
  const step = (by: number) => {
    if (props.turns.length < 2) return;
    const from = aim?.from === props.current ? aim.to : props.current;
    // Before the first turn (nothing read yet) Down goes to the first.
    jump(from < 0 ? (by > 0 ? 0 : last()) : from + by);
  };
  appKey(turnKeys.previous, () => step(-1), { when: "always" });
  appKey(turnKeys.next, () => step(1), { when: "always" });

  let carried = 0;
  const ticks = () => ticksOf(props.turns.length, height());
  const currentTick = () => ticks().findIndex((tick) => props.current >= tick.first && props.current <= tick.last);
  /** The turn a tick shows and jumps to: the current one when it stands for it, else its run's first. */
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
        onMouseLeave={() => hovered.set(null)}
        class={`w-6 self-stretch justify-center px-1 opacity-50 hover:opacity-100 ${reduceMotion() ? "" : "transition-opacity duration-150"}`}
      >
        {/* Each tick its natural room while they fit; past that they shrink alike, and past `leastRoom` share. */}
        <View class="max-h-full">
          <Each of={ticks()} key={(tick) => `${tick.first}-${tick.last}`}>
            {(tick, index) => {
              const turn = () => props.turns[turnOf(tick())];
              const current = () => index() === currentTick();
              /** How far the tick is from the one under the pointer: the ticks around it lengthen, as T3 Code's fisheye. */
              const near = () => {
                const at = hovered();
                return at === null ? Infinity : Math.abs(at - index());
              };
              const more = () => tick().last - tick().first;
              return (
                <View
                  role="button"
                  accessibilityLabel={`Jump to prompt ${turnOf(tick()) + 1}: ${previewOf(turn()?.text ?? "")}`}
                  accessibilityState={{ selected: current() }}
                  onPress={() => jump(turnOf(tick()))}
                  onMouseEnter={() => hovered.set(index())}
                  tooltip={
                    <Tooltip placement="right" delay={150} offset={6} class="max-w-72 gap-1 rounded-(--radius-control) border border-border bg-popover px-2.5 py-1.5 shadow-sm">
                      <Text class="line-clamp-4 text-xs text-popover-foreground">{previewOf(turn()?.text ?? "")}</Text>
                      <If when={more()}>
                        <Text class="text-xs text-faint">{`and ${more()} more ${more() === 1 ? "prompt" : "prompts"}`}</Text>
                      </If>
                    </Tooltip>
                  }
                  class="h-3 min-h-0 shrink justify-center"
                >
                  <View
                    class={`h-0.5 rounded-full ${current() ? "bg-foreground" : near() === 0 ? "bg-muted-foreground" : "bg-faint"} ${
                      current() || near() === 0 ? "w-4" : near() === 1 ? "w-3" : "w-2"
                    }`}
                  />
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </If>
  );
}
