// Usage as Koi shows it: one short line under a reply, and behind it (and behind a session's title, its ⋯ menu and
// Settings → Usage) the same pictures (`ui/usage-charts.tsx`): the headline figures, the token mix, the context's ring
// and each model's share. This module turns what harnesses and the store report into those pictures' data.
import { Scroll, Text, untracked, View } from "nsh";
import type { Host } from "../host";
import type { AgentMessage, AgentMetadata } from "../host/messages";
import type { UsageModel, UsageReport, UsageTotals } from "../host/session-store";
import { agents, isAgent } from "../host/agents";
import { type ContextUse, contextOf } from "../host/context";
import { queries } from "../host/queries";
import { efforts } from "../harness/settings";
import { messageOf } from "../lib/errors";
import { Button } from "../ui/button";
import { overlayForm } from "../ui/surface";
import { Dialog } from "../ui/dialog";
import { inset } from "../ui/scale";
import { BottomSheet } from "../ui/sheet";
import { Reveal } from "../ui/reveal";
import { type } from "../ui/type";
import { compact, ContextGauge, exact, type Figure, Figures, type Mix, mixOf, type Share, Shares, TokenMix } from "../ui/usage-charts";
import { duration } from "../ui/time";
import { sessionOf } from "../host/session-table";

export { compact };

/** "$0.08", "$1.20", "<$0.01". */
export const dollars = (usd: number) => (usd > 0 && usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`);
/** "$0.0842": a cost as the harness reported it, for a screen reader and a delegated run's detail. */
const fullDollars = (usd: number) => `$${usd.toFixed(4)}`;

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

/** "12.4k tokens · $0.08", or whichever of the two is known. */
const amountOf = (tokens?: number, costUsd?: number) =>
  [tokens === undefined ? "" : `${compact(tokens)} tokens`, costUsd === undefined ? "" : dollars(costUsd)].filter(Boolean).join(" · ");

/** The headline figures of a count: its tokens and cost, where known. */
function figuresOf(tokens?: number, costUsd?: number): Figure[] {
  return [
    ...(tokens === undefined ? [] : [{ label: "Tokens", value: compact(tokens), words: exact(tokens) }]),
    ...(costUsd === undefined ? [] : [{ label: "Cost", value: dollars(costUsd), words: fullDollars(costUsd) }]),
  ];
}

/** A turn's usage as its details show it. */
export type TurnDetails = {
  figures: Figure[];
  mix?: Mix;
  context?: ContextUse;
  /** Which harness and model answered, and how hard it reasoned: "Claude Code · Opus 4.5 · High effort". */
  facts: string[];
  delegated: { machineName: string; amount: string; words: string }[];
};

/** The finished run's usage, its line and its details, then, beside its own, what its delegated runs used on their
 * machines (`delegatedUsage`); none where neither said anything. */
export function usageOf(metadata: AgentMetadata | undefined, modelName: ModelName = (id) => id, delegated: readonly DelegatedUsage[] = []) {
  const own = ownUsage(metadata, modelName);
  if (!own && !delegated.length) return undefined;
  const away = delegated.map(({ machineName, totalTokens, costUsd }) => ({
    machineName,
    line: `${totalTokens === undefined ? dollars(costUsd ?? 0) : `${compact(totalTokens)} tokens`} on ${machineName}`,
    amount: amountOf(totalTokens, costUsd),
    words: [totalTokens === undefined ? "" : `${exact(totalTokens)} tokens`, costUsd === undefined ? "" : fullDollars(costUsd)].filter(Boolean).join(", "),
  }));
  const details: TurnDetails = {
    figures: own?.figures ?? [],
    mix: own?.mix,
    context: own?.context,
    facts: own?.facts ?? [],
    delegated: away.map(({ machineName, amount, words }) => ({ machineName, amount, words })),
  };
  return { line: [own?.line ?? "", ...away.map(({ line }) => line)].filter(Boolean).join(" · "), details };
}

/** The turn's own model and the usage its harness reported. */
function ownUsage(metadata: AgentMetadata | undefined, modelName: ModelName) {
  if (!metadata) return undefined;
  const { usage, costUsd, model, harness, reportedModel, requestedModel, effort, durationMs } = metadata;
  const reported = usage?.inputTokens !== undefined || usage?.outputTokens !== undefined;
  const tokens = usage?.totalTokens ?? (reported ? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0) : undefined);
  if (tokens === undefined && costUsd === undefined && !harness) return undefined;
  const agent = harness && isAgent(harness) ? harness : undefined;
  const harnessLabel = agent ? agents[agent].label : harness;
  // To the nearest second: a finished turn's time, not a count.
  const took = durationMs === undefined ? undefined : duration(Math.round(durationMs / 1000) * 1000);
  const line = [
    tokens === undefined ? "" : `${compact(tokens)} tokens`,
    costUsd === undefined ? "" : dollars(costUsd),
    model ? modelName(model, harness) : harnessLabel,
    took ?? "",
  ].filter(Boolean);
  const effortLabel = effort && (efforts.find(({ id }) => id === effort)?.label ?? effort);
  return {
    line: line.join(" · "),
    figures: [...figuresOf(tokens, costUsd), ...(took === undefined ? [] : [{ label: "Took", value: took }])],
    mix: usage && mixOf({
      totalTokens: tokens,
      inputTokens: usage.inputTokens,
      noCacheTokens: usage.inputTokenDetails?.noCacheTokens,
      cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens,
      cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens,
      outputTokens: usage.outputTokens,
      reasoningTokens: usage.outputTokenDetails?.reasoningTokens,
    }),
    context: agent && contextOf(agents[agent].harness, metadata),
    facts: [
      [harnessLabel, model ? modelName(model, harness) : "", effortLabel ? `${effortLabel} effort` : ""].filter(Boolean).join(" · "),
      requestedModel && reportedModel && requestedModel !== reportedModel ? `Asked for ${modelName(requestedModel, harness)}` : "",
    ].filter(Boolean),
  };
}

/** A hairline between the parts of a usage card, which the first part has none of. */
const part = "border-t-(length:--hairline) border-line pt-3 first:border-t-0 first:pt-0";

/** A turn's details: its figures, its mix, its context, who answered, and what it delegated. */
export function TurnCard(props: { details: TurnDetails }) {
  return (
    <View class="gap-3">
      <If when={props.details.figures.length || props.details.mix}>
        <View class={`${part} gap-3`}>
          <If when={props.details.figures.length}><Figures figures={props.details.figures} /></If>
          <If when={props.details.mix}>{(mix) => <TokenMix mix={mix()} />}</If>
        </View>
      </If>
      <If when={props.details.context || props.details.facts.length}>
        <View class={`${part} gap-2`}>
          <If when={props.details.context}>{(context) => <ContextGauge tokens={context().tokens} window={context().window} />}</If>
          <Each of={props.details.facts} key="index">{(fact) => <Text class={`${type.meta} text-muted-foreground`}>{fact()}</Text>}</Each>
        </View>
      </If>
      <If when={props.details.delegated.length}>
        <View class={`${part} gap-1`}>
          <Text class={`${type.meta} font-medium text-foreground`}>Delegated, counted on each machine</Text>
          <Each of={props.details.delegated} key={(run) => run.machineName}>
            {(run) => (
              <View accessibilityLabel={`${run().machineName}: ${run().words}`} class="flex-row items-baseline gap-3">
                <Text class={`min-w-0 flex-1 line-clamp-1 ${type.meta} text-foreground`}>{run().machineName}</Text>
                <Text class={`${type.meta} text-muted-foreground tabular-nums`}>{run().amount}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function TurnUsage(props: { metadata?: AgentMetadata; modelName?: ModelName; delegated?: readonly DelegatedUsage[] }) {
  return (
    <If when={usageOf(props.metadata, props.modelName, props.delegated)}>
      {(usage) => (
        <Reveal label={`Usage: ${usage().line}`} title="Turn usage" placement="top" width="w-80" trigger={<Text class="text-xs text-muted-foreground tabular-nums">{usage().line}</Text>}>
          {() => <TurnCard details={usage().details} />}
        </Reveal>
      )}
    </If>
  );
}

/** A model's name and the harness that ran it, as a row names them. */
const modelLabel = (entry: Pick<UsageModel, "model" | "harness">) => entry.model ?? (entry.harness && isAgent(entry.harness) ? agents[entry.harness].label : entry.harness) ?? "Unknown model";
const harnessLabel = (id?: string) => (id && isAgent(id) ? agents[id].label : id);

/** The figures of a session's or a range's totals: tokens, cost and how many replies reported them. */
export const totalsFigures = (counts: UsageTotals): Figure[] => [
  ...figuresOf(counts.totalTokens, counts.costUsd),
  { label: counts.messages === 1 ? "Reply" : "Replies", value: exact(counts.messages) },
];

/** The token mix of a session's or a range's totals. */
export const totalsMix = (counts: UsageTotals) => mixOf(counts);

/** Each model's share of the tokens (of the cost where no model counted tokens), its amount in words. `detail` adds to
 * the harness's name (Settings: the machine). */
export function modelShares(models: readonly (UsageModel & { detail?: string })[]): Share[] {
  const byTokens = models.some((entry) => entry.totalTokens !== undefined);
  return models.map((entry) => ({
    key: JSON.stringify([entry.harness, entry.model, entry.detail]),
    label: modelLabel(entry),
    detail: [entry.model ? harnessLabel(entry.harness) : undefined, entry.detail].filter(Boolean).join(" on ") || undefined,
    value: (byTokens ? entry.totalTokens : entry.costUsd) ?? 0,
    amount: amountOf(entry.totalTokens, entry.costUsd) || `${entry.messages} replies`,
  }));
}

/** What a share of `models` measures, for a screen reader. */
export const sharesUnit = (models: readonly UsageModel[]) => (models.some((entry) => entry.totalTokens !== undefined) ? "of the tokens" : "of the cost");

/** A session's usage: its figures and mix, how full its context is, and, where several models answered, each one's share. */
export function SessionUsage(props: { report: UsageReport; context?: ContextUse }) {
  const one = () => (props.report.models.length === 1 ? props.report.models[0] : undefined);
  return (
    <View class="gap-3">
      <View class={`${part} gap-3`}>
        <Figures figures={totalsFigures(props.report.total)} />
        <If when={totalsMix(props.report.total)}>{(mix) => <TokenMix mix={mix()} />}</If>
      </View>
      <If when={props.context}>
        {(context) => <View class={part}><ContextGauge tokens={context().tokens} window={context().window} /></View>}
      </If>
      <If when={one()}>
        {(model) => <View class={part}><Text class={`${type.meta} text-muted-foreground`}>{[`All on ${modelLabel(model())}`, model().model ? harnessLabel(model().harness) : undefined].filter(Boolean).join(" · ")}</Text></View>}
      </If>
      <If when={props.report.models.length > 1}>
        <View class={`${part} gap-1`}>
          <Text class={`${type.meta} font-medium text-foreground`}>By model</Text>
          <Shares rows={modelShares(props.report.models)} unit={sharesUnit(props.report.models)} />
        </View>
      </If>
      <If when={props.report.modelsTruncated}><Text class={`${type.meta} text-muted-foreground`}>The totals include more models.</Text></If>
    </View>
  );
}

/** A session's usage as `host` reports it, with its loading, failing and empty states. */
export function SessionUsageOf(props: { host: Host; session: string }) {
  const usage = queries.usage(() => (props.host.usage ? [props.host, props.session] : undefined));
  const context = () => sessionOf(props.host, props.session)?.context;
  return (
    <>
      <If when={usage.error()}>{(error) => <Text class={`${type.meta} text-destructive`}>{messageOf(error())}</Text>}</If>
      <If when={usage.loading() && !usage()}><Text class={`${type.meta} text-muted-foreground`}>Loading usage…</Text></If>
      <If when={usage()?.total.messages ? usage() : undefined} else={
        <If when={!usage.loading() && !usage.error()}>
          <View class="gap-3">
            <If when={context()}>{(use) => <ContextGauge tokens={use().tokens} window={use().window} />}</If>
            <If when={props.host.usage}><Text class={`${type.meta} text-muted-foreground`}>No usage reported yet.</Text></If>
          </View>
        </If>
      }>
        {(report) => <SessionUsage report={report()} context={context()} />}
      </If>
    </>
  );
}

/**
 * A session's usage from its ⋯ menu: a dialog, or the bottom sheet where the surface rule says (`ui/surface.ts`: a hand
 * on the glass in a compact width, as `Reveal` and the pickers), decided as it opens. Both scroll what the room cannot
 * hold.
 */
export function SessionUsageDialog(props: { host: Host; session: string; onClose(): void }) {
  const sheet = untracked(() => overlayForm("form")) !== "popup";
  const title = <Text role="header" class={`${type.title} font-semibold text-foreground`}>Session usage</Text>;
  return sheet ? (
    <BottomSheet open onOpenChange={(open) => !open && props.onClose()} accessibilityLabel="Session usage">
      <Scroll class="shrink" contentClass={`gap-3 ${inset.sheet} pt-1 pb-4`}>
        {title}
        <SessionUsageOf host={props.host} session={props.session} />
      </Scroll>
    </BottomSheet>
  ) : (
    <Dialog open onClose={props.onClose} accessibilityLabel="Session usage">
      {title}
      {/* It gives way in a short window (a phone on its side), so the title and Done stay in the room. */}
      <Scroll class="max-h-96 shrink" contentClass="gap-3">
        <SessionUsageOf host={props.host} session={props.session} />
      </Scroll>
      <Button label="Done" onPress={props.onClose} />
    </Dialog>
  );
}
