import { Scroll, Text, View } from "nsh";
import type { Host } from "../host";
import type { AgentMessage, AgentMetadata } from "../host/messages";
import { agents, isAgent } from "../host/agents";
import { queries } from "../host/queries";
import { efforts } from "../harness/settings";
import { messageOf } from "../lib/errors";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Reveal } from "../ui/reveal";
import { compact } from "../lib/tokens";
import { elapsed } from "./runs";

export { compact };

/** "$0.08", "$1.20", "<$0.01". */
export const dollars = (usd: number) => (usd > 0 && usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`);

export type ModelName = (id: string, harness?: string) => string;

/**
 * What a turn's delegated runs used, by machine: each is a session on the machine that ran it, whose usage that machine
 * accounts (its Usage, under that session), so it shows beside the turn's own and is never added to it.
 */
export type DelegatedUsage = { hostId: string; machineName: string; totalTokens?: number; costUsd?: number };

/** The sum of what is known; none when neither is. */
const plus = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));

/** The delegated runs (`data-subagent` parts of origin `delegated`) in `messages` that reported usage, summed by machine. */
export function delegatedUsage(messages: readonly AgentMessage[]): DelegatedUsage[] {
  const byMachine = new Map<string, DelegatedUsage>();
  for (const message of messages)
    for (const part of message.parts) {
      if (part.type !== "data-subagent" || part.data.origin !== "delegated" || !part.data.remote) continue;
      const { usage, remote: { hostId, machineName } } = part.data;
      if (usage?.totalTokens === undefined && usage?.costUsd === undefined) continue;
      const known = byMachine.get(hostId);
      byMachine.set(hostId, { hostId, machineName, totalTokens: plus(known?.totalTokens, usage.totalTokens), costUsd: plus(known?.costUsd, usage.costUsd) });
    }
  return [...byMachine.values()];
}

/** "3.1k tokens on Studio" (its cost, where it reported no tokens), and the same in full for the breakdown. */
function delegatedLines({ machineName, totalTokens, costUsd }: DelegatedUsage) {
  const full = [totalTokens === undefined ? "" : `${totalTokens.toLocaleString("en-US")} tokens`, costUsd === undefined ? "" : `$${costUsd.toFixed(4)}`];
  return {
    line: `${totalTokens === undefined ? dollars(costUsd ?? 0) : `${compact(totalTokens)} tokens`} on ${machineName}`,
    detail: `Delegated to ${machineName}: ${full.filter(Boolean).join(", ")}, counted there`,
  };
}

/** The finished run's model and any usage the harness reported, then, beside it, what its delegated runs used on their
 * machines (`delegatedUsage`). */
export function usageOf(metadata: AgentMetadata | undefined, modelName: ModelName = (id) => id, delegated: readonly DelegatedUsage[] = []) {
  const own = ownUsage(metadata, modelName);
  if (!own && !delegated.length) return undefined;
  const away = delegated.map(delegatedLines);
  return {
    line: [own?.line ?? "", ...away.map(({ line }) => line)].filter(Boolean).join(" · "),
    breakdown: [...(own?.breakdown ?? []), ...away.map(({ detail }) => detail)],
  };
}

/** The turn's own model and the usage its harness reported. */
function ownUsage(metadata: AgentMetadata | undefined, modelName: ModelName) {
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

export function TurnUsage(props: { metadata?: AgentMetadata; modelName?: ModelName; delegated?: readonly DelegatedUsage[] }) {
  return (
    <If when={usageOf(props.metadata, props.modelName, props.delegated)}>
      {(usage) => (
        <Reveal label={`Usage: ${usage().line}`} title="Turn usage" placement="top" trigger={<Text class="text-xs text-muted-foreground tabular-nums">{usage().line}</Text>}>
          {() => <Each of={usage().breakdown} key="index">{(line) => <Text class="text-sm text-popover-foreground tabular-nums">{line()}</Text>}</Each>}
        </Reveal>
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
      <Each of={rows()} key={(row) => row.label}>{(row) => <View class="flex-row justify-between gap-3"><Text class="text-sm text-muted-foreground">{row().label}</Text><Text class="text-sm text-foreground tabular-nums">{row().count?.toLocaleString()}</Text></View>}</Each>
      <If when={props.counts.costUsd != null}><View class="flex-row justify-between gap-3"><Text class="text-sm text-muted-foreground">Reported cost</Text><Text class="text-sm text-foreground tabular-nums">{dollars(props.counts.costUsd ?? 0)}</Text></View></If>
    </View>
  );
}

export function SessionUsageDialog(props: { host: Host; session: string; onClose(): void }) {
  const usage = queries.usage(() => [props.host, props.session]);
  return (
    <Dialog open onClose={props.onClose} accessibilityLabel="Session usage">
      <Text class="text-base font-semibold text-foreground">Session usage</Text>
      {/* It gives way in a short window (a phone on its side), so the title and Done stay in the room. */}
      <Scroll class="max-h-80 shrink" contentClass="gap-3">
        <If when={usage.error()}>{(error) => <Text class="text-sm text-destructive">{messageOf(error())}</Text>}</If>
        <If when={usage.loading() && !usage()}><Text class="text-sm text-muted-foreground">Loading usage…</Text></If>
        <If when={!usage.loading() && !usage.error() && !usage()?.total.messages}><Text class="text-sm text-muted-foreground">No usage reported for this session.</Text></If>
        <If when={usage()?.total.messages ? usage() : undefined}>
          {(report) => <>
            <UsageCounts counts={report().total} />
            <Each of={report().models} key="index">{(model) => <View class="gap-1 border-t-(length:--hairline) border-line pt-2"><Text class="text-sm font-medium text-foreground">{model().model ?? model().harness ?? "Unknown model"}</Text><UsageCounts counts={model()} /></View>}</Each>
            <If when={report().modelsTruncated}><Text class="text-xs text-muted-foreground">The total includes additional models.</Text></If>
          </>}
        </If>
      </Scroll>
      <Button label="Done" onPress={props.onClose} />
    </Dialog>
  );
}
