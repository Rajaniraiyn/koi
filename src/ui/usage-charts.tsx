// The pictures of usage: what a turn, a session or a range of days used, said at a glance and exact on demand. One set
// for every surface (a turn's details, a session's card and dialog, Settings → Usage), so a color, a figure and a
// legend mean the same thing everywhere.
// - `Figures`: the headline numbers (tokens, cost, time) big over their names, in place of rows of "label: number".
// - `TokenMix`: what the tokens were (new input, cache reads and writes, output, reasoning) as a donut with its
//   legend beside it, so "most of it came from the cache" shows before a number is read.
// - `ContextGauge`: how full the model's context window is, as a ring.
// - `Shares`: rows (models, machines) each with a bar of its share of the whole.
// Nothing is only in a picture: the legend and the rows carry the numbers, the donut's hole says the exact count and
// share of the part picked (the slice under the pointer or the keys' step, or a legend row pressed by any input), and
// screen readers hear the same in words.
// Colors are the theme's chart tokens (held to 3:1 on every surface by `theme/contrast.test.ts`), never the accent's,
// so a blue or violet accent never doubles a slice's color; the cache's reads are the faint ink, as they are the cheap,
// repeated part. Room adapts by container (`@container`, nsh.json's `medium`), never by the device.
import { signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Arc, Pie, Plot, type PlotMotion } from "nsh/base/plot";
import { durations, structural } from "./motion";
import { focusRing, hover, press } from "./states";
import { type } from "./type";
import { compact } from "../lib/tokens";

export { compact };

/** "12,400": a count in full. */
export const exact = (n: number) => Math.round(n).toLocaleString("en-US");
/** "89%", "<1%" for a share above none that rounds to none. */
export const percent = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);

/** How the charts move: drawn in over a morph, the hover fading quickly, the keys' step on the structural spring. nsh
 * shows all of it at once under reduced motion. */
const motion: PlotMotion = {
  appear: { duration: durations.morph, easing: "easeOut" },
  update: { duration: durations.morph, easing: "easeOut" },
  enter: { duration: durations.quick, easing: "easeOut" },
  exit: { duration: durations.quick, easing: "easeOut" },
  pointer: structural,
};

/** The kinds of token a mix tells apart, in the order every legend lists them: what went in, then what came out. */
export type MixPart = "fresh" | "cacheRead" | "cacheWrite" | "output" | "reasoning" | "unsplit";

/** Each kind's legend label, its word under a share in the donut's hole ("93% cached"), and its colors. */
const parts: Record<MixPart, { label: string; short: string; fill: string; swatch: string }> = {
  fresh: { label: "New input", short: "new", fill: "fill-chart-3", swatch: "bg-chart-3" },
  cacheRead: { label: "Cache reads", short: "cached", fill: "fill-faint", swatch: "bg-faint" },
  cacheWrite: { label: "Cache writes", short: "written", fill: "fill-chart-4", swatch: "bg-chart-4" },
  output: { label: "Output", short: "output", fill: "fill-chart-2", swatch: "bg-chart-2" },
  reasoning: { label: "Reasoning", short: "reasoning", fill: "fill-chart-5", swatch: "bg-chart-5" },
  unsplit: { label: "Other", short: "other", fill: "fill-muted-foreground/40", swatch: "bg-muted-foreground/40" },
};

export type MixSlice = { part: MixPart; tokens: number };
export type Mix = { total: number; slices: MixSlice[] };

/** Token counts as harnesses report them (the AI SDK's): input counts the cache's reads and writes, output counts reasoning. */
export type TokenCounts = {
  totalTokens?: number;
  inputTokens?: number;
  noCacheTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
};

/** What `counts` were made of, each kind once (input less the cache, output less reasoning), and what the total holds
 * beyond the kinds reported as not broken down; none where no kind was reported. */
export function mixOf(counts: TokenCounts): Mix | undefined {
  const read = counts.cacheReadTokens ?? 0;
  const written = counts.cacheWriteTokens ?? 0;
  const reasoning = counts.reasoningTokens ?? 0;
  const fresh = counts.noCacheTokens ?? (counts.inputTokens === undefined ? 0 : Math.max(0, counts.inputTokens - read - written));
  const output = counts.outputTokens === undefined ? 0 : Math.max(0, counts.outputTokens - reasoning);
  const known: MixSlice[] = [
    { part: "fresh", tokens: fresh },
    { part: "cacheRead", tokens: read },
    { part: "cacheWrite", tokens: written },
    { part: "output", tokens: output },
    { part: "reasoning", tokens: reasoning },
  ];
  const sum = known.reduce((all, slice) => all + slice.tokens, 0);
  if (sum <= 0) return undefined;
  const total = Math.max(sum, counts.totalTokens ?? 0);
  const slices = [...known, { part: "unsplit" as const, tokens: total - sum }].filter((slice) => slice.tokens > 0);
  return { total, slices };
}

/** "Read from cache, 412,345 tokens, 89%". */
const sliceWords = (slice: MixSlice, total: number) => `${parts[slice.part].label}, ${exact(slice.tokens)} tokens, ${percent(slice.tokens / total)}`;

/** The mix's largest part: what the donut's hole says at rest. */
const largest = (mix: Mix) => [...mix.slices].sort((a, b) => b.tokens - a.tokens)[0];

/** The mix in a sentence for a screen reader: the largest part first. */
const mixWords = (mix: Mix) => `${exact(mix.total)} tokens, ${percent(largest(mix).tokens / mix.total)} ${parts[largest(mix).part].short}`;

/**
 * The donut and its legend side by side. The hole says the largest part's share ("93% cached"). A part is picked by
 * the slice under the pointer (or the one the arrow keys step to, the plot being a stop of the focus), or by its legend
 * row, a button for every input (a tap, a click, Enter): its slice lifts, its row lights, and the hole says its share
 * and exact count. Pressing the row again lets it go. `large` where the box is wide (Settings).
 */
export function TokenMix(props: { mix: Mix; size?: "small" | "large" }) {
  const hovered = signal<number | null>(null);
  const chosen = signal<number | null>(null);
  const index = () => hovered() ?? chosen();
  const picked = () => props.mix.slices[index() ?? -1];
  const shown = () => picked() ?? largest(props.mix);
  const ring = () => (props.size === "large" ? "size-28" : "size-22");
  return (
    <View class="flex-row items-center gap-3">
      <Plot
        data={props.mix.slices}
        class={`${ring()} shrink-0 rounded-full ${focusRing}`}
        motion={motion}
        appearGeneration={1}
        onHoverChange={({ index }) => hovered.set(index)}
        accessibilityLabel="Token mix"
        accessibilityValue={{ text: picked() ? sliceWords(picked(), props.mix.total) : mixWords(props.mix) }}
      >
        <Pie
          value="tokens"
          innerRadius="68%"
          padAngle={0.03}
          cornerRadius={2}
          hoverLift={3}
          hoverDim={0.45}
          sliceClass={(row: MixSlice) => parts[row.part].fill}
        />
        <View accessibilityElementsHidden class="pointer-events-none absolute inset-0 items-center justify-center">
          <Text class={`${type.body} font-semibold text-foreground tabular-nums`}>{percent(shown().tokens / props.mix.total)}</Text>
          <Text class={`${type.meta} text-muted-foreground tabular-nums`}>{picked() ? exact(shown().tokens) : parts[shown().part].short}</Text>
        </View>
      </Plot>
      <View class="min-w-0 max-w-80 flex-1 gap-0.5">
        <Each of={props.mix.slices} key={(row) => row.part}>
          {(row, at) => (
            <Button
              accessibilityLabel={sliceWords(row(), props.mix.total)}
              selected={chosen() === at()}
              onPress={() => chosen.update((was) => (was === at() ? null : at()))}
              class={`flex-row items-center gap-2 rounded-sm px-1.5 py-0.5 ${index() === at() ? "bg-selected" : ""} ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
            >
              <View class={`size-2 shrink-0 rounded-full ${parts[row().part].swatch}`} />
              <Text class={`min-w-0 flex-1 line-clamp-1 ${type.meta} text-foreground`}>{parts[row().part].label}</Text>
              <Text class={`${type.meta} text-foreground tabular-nums`}>{compact(row().tokens)}</Text>
              <Text class={`w-8 text-right ${type.meta} text-muted-foreground tabular-nums`}>{percent(row().tokens / props.mix.total)}</Text>
            </Button>
          )}
        </Each>
      </View>
    </View>
  );
}

export type Figure = { label: string; value: string; /** The figure in full words, for a screen reader ("$0.0842"). */ words?: string };

/** The headline numbers, big over their names, in one row that wraps where the box is narrow. */
export function Figures(props: { figures: Figure[] }) {
  return (
    <View class="flex-row flex-wrap gap-x-6 gap-y-2">
      <Each of={props.figures} key={(figure) => figure.label}>
        {(figure) => (
          <View accessibilityLabel={`${figure().label}: ${figure().words ?? figure().value}`} tooltip={figure().words} class="min-w-0">
            <Text class={`${type.title} font-semibold text-foreground tabular-nums`}>{figure().value}</Text>
            <Text class={`${type.meta} text-muted-foreground`}>{figure().label}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** How full a window is, by how close to its end: the accent while there is room, the warning's color near the end, the
 * destructive one where the next turn may not fit. */
function fullness(share: number) {
  if (share >= 0.9) return "fill-destructive";
  return share >= 0.75 ? "fill-warn" : "fill-primary";
}

/**
 * How much of the model's context window the conversation fills: a ring and the share in words, or, where the window's
 * size is unknown, the tokens alone. `tokens` and `window` are the harness's (`HarnessContext.window`).
 */
export function ContextGauge(props: { tokens: number; window?: number }) {
  const share = () => (props.window ? Math.min(1, props.tokens / props.window) : undefined);
  return (
    <View
      accessibilityLabel={props.window ? `Context: ${exact(props.tokens)} of ${exact(props.window)} tokens, ${percent(props.tokens / props.window)}` : `Context: ${exact(props.tokens)} tokens`}
      class="flex-row items-center gap-2.5"
    >
      <If when={share()}>
        {(filled) => (
          <Plot data={[]} interactive={false} motion={motion} appearGeneration={1} class="size-7 shrink-0">
            <Arc innerRadius="66%" class="fill-input" />
            <Arc innerRadius="66%" endAngle={Math.max(0.04, filled()) * 2 * Math.PI} cornerRadius={4} class={fullness(filled())} />
          </Plot>
        )}
      </If>
      <View class="min-w-0 flex-1">
        <Text class={`${type.meta} text-foreground`}>
          {props.window ? `${percent(props.tokens / props.window)} of the context window` : `${compact(props.tokens)} tokens in context`}
        </Text>
        <If when={props.window}>
          {(window) => <Text class={`${type.meta} text-muted-foreground tabular-nums`}>{`${compact(props.tokens)} of ${compact(window())} tokens`}</Text>}
        </If>
      </View>
    </View>
  );
}

export type Share = { key: string; label: string; detail?: string; /** What the bar measures. */ value: number; /** The row's numbers in words ("12.4k tokens · $0.12"). */ amount: string };

/**
 * Rows of a whole, each with a bar of its share (`value` of the rows' sum): a session's or a range's models, Settings'
 * machines. Wide, the bar sits between the name and the numbers; narrow, under them. `rowClass` is each row's box
 * (Settings' dividers and insets), `unit` names what the bars measure for a screen reader ("of the tokens").
 */
export function Shares(props: { rows: Share[]; unit: string; rowClass?: string }) {
  const sum = () => props.rows.reduce((all, row) => all + row.value, 0);
  const words = (row: Share) => [row.label, row.detail, row.amount, sum() > 0 ? `${percent(row.value / sum())} ${props.unit}` : ""].filter(Boolean).join(", ");
  return (
    <View class="@container">
      <Each of={props.rows} key={(row) => row.key}>
        {(row) => (
          <View
            accessibilityLabel={words(row())}
            tooltip={words(row())}
            class={`flex-row items-center gap-x-4 gap-y-1.5 @max-medium:flex-col @max-medium:items-stretch ${props.rowClass ?? "py-1.5"}`}
          >
            <View class="min-w-0 flex-1 flex-row items-center gap-3">
              <View class="min-w-0 flex-1">
                <Text class={`line-clamp-1 ${type.body} text-foreground`}>{row().label}</Text>
                <If when={row().detail}>{(detail) => <Text class={`line-clamp-1 ${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
              </View>
              <Text class={`${type.meta} text-muted-foreground tabular-nums`}>{row().amount}</Text>
            </View>
            {/* A row with nothing counted (a machine left out) has no bar: an empty track would read as a share of none. */}
            <If when={row().value > 0} else={<View class="w-40 @max-medium:hidden" />}>
              <View class="h-1.5 w-40 flex-row overflow-hidden rounded-full bg-input @max-medium:w-full">
                <View class="h-full rounded-full bg-primary" style={{ width: `${(100 * row().value) / sum()}%` }} />
              </View>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}
