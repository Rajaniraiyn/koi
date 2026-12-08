import { Scroll, Text, View } from "nsh";
import { Tooltip } from "nsh/base";
import type { Host } from "../host";
import type { AgentMetadata } from "../host/messages";
import { agents, isAgent } from "../host/agents";
import { queries } from "../host/queries";
import { efforts } from "../harness/settings";
import { messageOf } from "../lib/errors";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { elapsed } from "./runs";

/** "940", "12.4k", "1.2M". */
export const compact = (n: number) => {
  const [scale, unit] = n >= 999_950 ? [1_000_000, "M"] : n >= 1000 ? [1000, "k"] : [1, ""];
  return `${Number((n / scale).toFixed(scale === 1 ? 0 : 1))}${unit}`;
};

/** "$0.08", "$1.20", "<$0.01". */
export const dollars = (usd: number) => (usd > 0 && usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`);

export type ModelName = (id: string, harness?: string) => string;

/** The finished run's model and any usage the harness reported. */
export function usageOf(metadata: AgentMetadata | undefined, modelName: ModelName = (id) => id) {
  if (!metadata) return undefined;
  const { usage, costUsd, model, harness, reportedModel, requestedModel, effort, durationMs } = metadata;
  const reported = usage?.inputTokens !== undefined || usage?.outputTokens !== undefined;
  const tokens = usage?.totalTokens ?? (reported ? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0) : undefined);
  if (tokens === undefined && costUsd === undefined && !harness) return undefined;
  const harnessLabel = harness && isAgent(harness) ? agents[harness].label : harness;
  const seconds = durationMs === undefined ? undefined : Math.round(durationMs / 1000);
  const line = [
    tokens === undefined ? "" : `${compact(tokens)} tokens`,
    costUsd === undefined ? "" : dollars(costUsd),
    model ? modelName(model, harness) : harnessLabel,
    seconds === undefined ? "" : elapsed(seconds),
  ].filter(Boolean);
  const count = (label: string, n: number | undefined) => (n ? [`${label}: ${n.toLocaleString("en-US")}`] : []);
  const breakdown = [
    ...count("Input tokens", usage?.inputTokens),
    ...count("Read from cache", usage?.inputTokenDetails?.cacheReadTokens),
    ...count("Written to cache", usage?.inputTokenDetails?.cacheWriteTokens),
    ...count("Output tokens", usage?.outputTokens),
    ...count("Reasoning", usage?.outputTokenDetails?.reasoningTokens),
    ...(costUsd === undefined ? [] : [`Estimated cost: $${costUsd.toFixed(4)}`]),
    ...(harnessLabel ? [`Harness: ${harnessLabel}`] : []),
    ...(model ? [`Model: ${model}`] : []),
    ...(requestedModel && reportedModel && requestedModel !== reportedModel ? [`Requested model: ${requestedModel}`] : []),
    ...(effort ? [`Reasoning effort: ${efforts.find(({ id }) => id === effort)?.label ?? effort}`] : []),
    ...(seconds === undefined ? [] : [`Took ${elapsed(seconds)}`]),
  ];
  return { line: line.join(" · "), breakdown };
}

export function TurnUsage(props: { metadata?: AgentMetadata; modelName?: ModelName }) {
  return (
    <If when={usageOf(props.metadata, props.modelName)}>
      {(usage) => (
        <View
          accessibilityLabel={`Usage: ${usage().line}`}
          tooltip={
            <Tooltip class="gap-0.5 rounded-(--radius-control) border-(length:--hairline) border-border bg-popover px-2 py-1 shadow-sm">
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

type Counts = NonNullable<Awaited<ReturnType<NonNullable<Host["usage"]>>>>["total"];

export function UsageCounts(props: { counts: Counts }) {
  const rows = () => [
    { label: "Total tokens", count: props.counts.totalTokens },
    { label: "Input", count: props.counts.inputTokens },
    { label: "Output", count: props.counts.outputTokens },
    { label: "Read from cache", count: props.counts.cacheReadTokens },
    { label: "Written to cache", count: props.counts.cacheWriteTokens },
    { label: "Reasoning", count: props.counts.reasoningTokens },
  ].filter(({ count }) => count !== null && count !== undefined);
  return (
    <View class="gap-1">
      <Each of={rows()} key={(row) => row.label}>{(row) => <View class="flex-row justify-between gap-3"><Text class="text-sm text-muted-foreground">{row().label}</Text><Text class="text-sm tabular-nums">{row().count?.toLocaleString()}</Text></View>}</Each>
      <If when={props.counts.costUsd != null}><View class="flex-row justify-between gap-3"><Text class="text-sm text-muted-foreground">Reported cost</Text><Text class="text-sm tabular-nums">{dollars(props.counts.costUsd ?? 0)}</Text></View></If>
    </View>
  );
}

export function SessionUsageDialog(props: { host: Host; session: string; onClose(): void }) {
  const usage = queries.usage(() => [props.host, props.session]);
  return (
    <Dialog open onClose={props.onClose} accessibilityLabel="Session usage">
      <Text class="text-base font-semibold">Session usage</Text>
      <Scroll class="max-h-80" contentClass="gap-3">
        <If when={usage.error()}>{(error) => <Text class="text-sm text-destructive">{messageOf(error())}</Text>}</If>
        <If when={usage.loading() && !usage()}><Text class="text-sm text-muted-foreground">Loading usage…</Text></If>
        <If when={!usage.loading() && !usage.error() && !usage()?.total.messages}><Text class="text-sm text-muted-foreground">No usage reported for this session.</Text></If>
        <If when={usage()?.total.messages ? usage() : undefined}>
          {(report) => <>
            <UsageCounts counts={report().total} />
            <Each of={report().models} key="index">{(model) => <View class="gap-1 border-t-(length:--hairline) border-line pt-2"><Text class="text-sm font-medium">{model().model ?? model().harness ?? "Unknown model"}</Text><UsageCounts counts={model()} /></View>}</Each>
            <If when={report().modelsTruncated}><Text class="text-xs text-muted-foreground">The total includes additional models.</Text></If>
          </>}
        </If>
      </Scroll>
      <Button label="Done" onPress={props.onClose} />
    </Dialog>
  );
}
