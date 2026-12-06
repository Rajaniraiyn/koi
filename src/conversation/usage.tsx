// What a finished turn used, in one quiet line under it ("12.4k tokens · $0.08 · Opus 5.5 · 42s"), its
// breakdown in a tooltip: the reply's metadata (tokens, cost, duration, model) as the agent reported it.
import { Text, View } from "nsh";
import { Tooltip } from "nsh/base";
import type { AgentMetadata } from "../host/messages";
import { elapsed } from "./runs";

/** A count as a status line says it: "940", "12.4k", "1.2M". */
export const compact = (n: number) => {
  const [scale, unit] = n >= 999_950 ? [1_000_000, "M"] : n >= 1000 ? [1000, "k"] : [1, ""];
  return `${Number((n / scale).toFixed(scale === 1 ? 0 : 1))}${unit}`;
};

/** Dollars as a status line says them: "$0.08", "$1.20", and under a cent "<$0.01". */
export const dollars = (usd: number) => (usd > 0 && usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`);

/**
 * A finished turn's usage as one line ("12.4k tokens · $0.08 · Opus 5.5 · 42s") and its breakdown, line by line;
 * what the agent did not report is left out, and none when it reported no tokens nor cost. `modelName`: a model's label.
 */
export function usageOf(metadata: AgentMetadata | undefined, modelName: (id: string) => string = (id) => id) {
  if (!metadata) return undefined;
  const { usage, costUsd, model, durationMs } = metadata;
  const reported = usage?.inputTokens !== undefined || usage?.outputTokens !== undefined;
  const tokens = usage?.totalTokens ?? (reported ? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0) : undefined);
  if (tokens === undefined && costUsd === undefined) return undefined;
  const seconds = durationMs === undefined ? undefined : Math.round(durationMs / 1000);
  const line = [
    tokens === undefined ? "" : `${compact(tokens)} tokens`,
    costUsd === undefined ? "" : dollars(costUsd),
    model ? modelName(model) : "",
    seconds === undefined ? "" : elapsed(seconds),
  ].filter(Boolean);
  const count = (label: string, n: number | undefined) => (n ? [`${label}: ${n.toLocaleString("en-US")}`] : []);
  const breakdown = [
    ...count("Input tokens", usage?.inputTokens),
    ...count("Read from cache", usage?.inputTokenDetails?.cacheReadTokens),
    ...count("Written to cache", usage?.inputTokenDetails?.cacheWriteTokens),
    ...count("Output tokens", usage?.outputTokens),
    ...count("Reasoning", usage?.outputTokenDetails?.reasoningTokens),
    ...(costUsd === undefined ? [] : [`Cost: $${costUsd.toFixed(4)}`]),
    ...(model ? [`Model: ${model}`] : []),
    ...(seconds === undefined ? [] : [`Took ${elapsed(seconds)}`]),
  ];
  return { line: line.join(" · "), breakdown };
}

/** Under a finished turn: what it used, in one quiet line, its breakdown in a tooltip. */
export function TurnUsage(props: { metadata: AgentMetadata | undefined; modelName?: (id: string) => string }) {
  return (
    <If when={usageOf(props.metadata, props.modelName)}>
      {(usage) => (
        <View
          accessibilityLabel={`Usage: ${usage().line}`}
          tooltip={
            <Tooltip class="gap-0.5 rounded-(--radius-control) border border-border bg-popover px-2 py-1 shadow-sm">
              <Each of={usage().breakdown} key="index">{(line) => <Text class="text-xs text-popover-foreground tabular-nums">{line()}</Text>}</Each>
            </Tooltip>
          }
          class="self-start"
        >
          <Text class="text-xs text-faint tabular-nums">{usage().line}</Text>
        </View>
      )}
    </If>
  );
}
