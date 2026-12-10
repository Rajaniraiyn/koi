import { type Accessor, batch, computed, resource, Scroll, signal, Text, View } from "nsh";
import { DatePicker } from "nsh/base";
import { Bar, Dot, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { machineList } from "../app/machines";
import { compact, dollars, modelShares, sharesUnit, totalsFigures, totalsMix } from "../conversation/usage";
import type { UsageOverview } from "../host";
import type { UsageModel, UsageTotals } from "../host/session-store";
import { Figures, Shares, TokenMix } from "../ui/usage-charts";
import { agents, isAgent } from "../host/agents";
import { queries } from "../host/queries";
import { messageOf } from "../lib/errors";
import { Button } from "../ui/button";
import { Surface } from "../ui/material";
import { MenuTrigger } from "../ui/menu";
import { Reveal } from "../ui/reveal";
import { actionFor, connected } from "../sidebar/machine";
import type { MachineEntry } from "../sync/machine";
import { divider, MenuRow, Row, Section } from "./parts";
import { type MachineReport, type MachineShare, mergeUsage } from "./usage-merge";

const dayMs = 86_400_000;
const isoDay = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
const displayDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const shortDay = (day: number) => displayDate.format(new Date(day * dayMs));
const harnessName = (id?: string) => id && isAgent(id) ? agents[id].label : id ?? "Unknown harness";
const options = (values: string[], all: string, title: (id: string) => string = (id) => id) =>
  [{ id: "", label: all }, ...[...new Set(values.filter(Boolean))].sort().map((id) => ({ id, label: title(id) }))];
const metrics = [{ id: "tokens", label: "Tokens" }, { id: "cost", label: "Reported cost" }] as const;
type Metric = (typeof metrics)[number]["id"];

function DailyUsage(props: { report: Pick<UsageOverview, "days" | "total">; from: number; to: number; metric: Metric }) {
  const hover = signal<number | null>(null);
  const cost = () => props.metric === "cost";
  const rows = computed(() => {
    const byDay = new Map(props.report.days.map(({ day, total }) => [day, total]));
    return Array.from({ length: props.to - props.from }, (_, index) => {
      const day = props.from + index;
      const total = byDay.get(day);
      return { day, value: cost() ? total?.costUsd : total ? total.totalTokens : 0 };
    });
  });
  const valueLabel = (value: number) => cost() ? dollars(value) : `${compact(value)} tokens`;
  const reported = (value?: number) => value === undefined ? "No report" : valueLabel(value);
  const pointLabel = () => {
    const row = rows()[hover() ?? -1];
    return row ? `${shortDay(row.day)} · ${reported(row.value)}` : undefined;
  };
  const chartLabel = () => cost() ? "Daily reported cost" : "Daily tokens";
  return (
    <If when={(cost() ? props.report.total.costUsd : props.report.total.totalTokens) !== undefined}
      else={<Text class="text-sm text-muted-foreground">No {cost() ? "cost" : "token count"} was reported in this range.</Text>}>
      <View class="pb-7 pl-12 pr-1 pt-2">
        <Plot
          class="h-44 w-full rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          data={rows()} y="value" xScale={{ type: "band" }}
          accessibilityLabel={chartLabel()} accessibilityValue={{ text: pointLabel() ?? chartLabel() }}
          onHoverChange={({ index }) => hover.set(index)}
          crossLineClass="w-px bg-border"
          tooltipContent={<Surface kind="tip" class="rounded-(--radius-control) px-2 py-1"><Text class="text-xs text-popover-foreground">{pointLabel()}</Text></Surface>}
        >
          <Grid class="stroke-line" />
          <If when={cost()} else={<Bar class="fill-primary" />}>
            <Line class="stroke-primary stroke-2" />
            <Dot class="fill-primary" r={2} />
          </If>
          <PlotAxis placement="left" ticks={4} labelClass="pr-2 text-xs text-muted-foreground" format={(value) => cost() ? dollars(value) : compact(value)} />
          <PlotAxis ticks={4} labelClass="pt-2 text-xs text-muted-foreground" format={(index) => shortDay(props.from + index)} />
        </Plot>
      </View>
      {/* The chart's hover shows one day; this is every day, for a finger, a keyboard and a screen reader. */}
      <Reveal label={`${chartLabel()} by day`} title={chartLabel()} width="w-72" class="self-start" trigger={<Text class="text-sm text-foreground underline">Values by day</Text>}>
        {() => (
          <Scroll class="max-h-64" contentClass="gap-1">
            <Each of={rows()} key={(row) => row.day}>
              {(row) => (
                <View class="flex-row justify-between gap-3">
                  <Text class="text-sm text-muted-foreground">{shortDay(row().day)}</Text>
                  <Text class="text-sm text-foreground tabular-nums">{reported(row().value)}</Text>
                </View>
              )}
            </Each>
          </Scroll>
        )}
      </Reveal>
    </If>
  );
}

/** A connected machine's host that reports usage, if `entry` is one. */
const reporting = (entry: MachineEntry) => (connected(entry.state) ? entry.state.host?.usageOverview && entry.state.host : undefined);
/** Why `entry` gives no usage: its connection's status (and error), else that its Koi keeps no reports. */
const whyNot = (entry: MachineEntry) =>
  connected(entry.state) ? "Runs a version of Koi without usage reports" : [actionFor(entry.state).status, entry.state.error].filter(Boolean).join(": ");

type Filter = { range: [number, number]; harness: string; model: string };

/** One machine's part of All machines: its report, through the same cache as the machine alone, or why there is none. */
async function machineReport(entry: MachineEntry, { range: [fromDay, toDay], harness, model }: Filter, refetching: boolean): Promise<MachineReport> {
  const { id, name } = entry;
  const host = reporting(entry);
  if (!host) return { id, name, reason: whyNot(entry) };
  try {
    const read = refetching ? queries.usageOverview.reload : queries.usageOverview.load;
    const report = await read(host, fromDay, toDay, harness, model);
    return report ? { id, name, report } : { id, name, reason: "Keeps no usage reports" };
  } catch (error) {
    return { id, name, reason: messageOf(error) };
  }
}

/** A report as shown: one machine's, or the sum over all of them (`MergedUsage`), which also lists each machine's share. */
type Shown = Omit<UsageOverview, "models"> & { models: (UsageModel & { machine?: string })[]; machines?: MachineShare[] };
type Loaded = Accessor<Shown | undefined> & { loading(): boolean; error(): unknown; refetch(): void };

/** A share's row as Settings' rows are: its divider and insets. */
const rowClass = `${divider} px-(--space-inset) py-2`;

/** "12.4k tokens · $0.12", else how many reports there were. */
const amount = (counts: UsageTotals) =>
  [counts.totalTokens === undefined ? "" : `${compact(counts.totalTokens)} tokens`, counts.costUsd === undefined ? "" : dollars(counts.costUsd)].filter(Boolean).join(" · ") ||
  `${counts.messages} reports`;

/** Usage on one machine, or, where there are several, on all of them by default (`machines`: the machines listed, for previews). */
export function Usage(props: { machines?: () => MachineEntry[] }) {
  const today = Math.floor(Date.now() / dayMs);
  const ranges = [7, 30, 90, 365].map((days) => ({
    label: `Last ${days} days`, value: [isoDay(today - days + 1), isoDay(today)] as [string, string],
  }));
  const range = signal<[number, number]>([today - 29, today + 1]);
  const rangeError = signal(false);
  /** The machine chosen; none: all machines, where there are several. */
  const machine = signal("");
  const harness = signal("");
  const model = signal("");
  const metric = signal<Metric>("tokens");
  const sources = () => props.machines?.() ?? machineList();
  const several = () => sources().length > 1;
  const available = computed(() => sources().flatMap((entry) => reporting(entry) ?? []));
  const host = () => (several() ? available().find((each) => each.id === machine()) : available()[0]);
  const everywhere = () => several() && !host();
  const all = queries.usageOverview(() => {
    const selected = host();
    return selected ? [selected, ...range(), "", ""] : undefined;
  });
  const filtered = queries.usageOverview(() => {
    const selected = host();
    return selected && (harness() || model()) ? [selected, ...range(), harness(), model()] : undefined;
  });
  /** All machines' usage under `filter`, asked again when a machine comes, goes or changes how it can answer. */
  const across = (filter: () => Filter | undefined) => {
    const keyOf = (asked: { entries: MachineEntry[]; filter: Filter }) =>
      JSON.stringify([asked.entries.map((entry) => [entry.id, entry.name, reporting(entry)?.id ?? whyNot(entry)]), asked.filter]);
    const asked = computed(() => {
      const shown = everywhere() ? filter() : undefined;
      return shown && { entries: sources(), filter: shown };
    }, { equals: (a, b) => a === b || (!!a && !!b && keyOf(a) === keyOf(b)) });
    return resource(asked, async ({ entries, filter }, { refetching }) => mergeUsage(await Promise.all(entries.map((entry) => machineReport(entry, filter, refetching)))));
  };
  const allAcross = across(() => ({ range: range(), harness: "", model: "" }));
  const filteredAcross = across(() => (harness() || model() ? { range: range(), harness: harness(), model: model() } : undefined));
  const unfiltered = (): Loaded => (everywhere() ? allAcross : all);
  const current = (): Loaded => (harness() || model() ? (everywhere() ? filteredAcross : filtered) : unfiltered());
  const harnesses = () => options([harness(), ...(unfiltered()()?.models ?? []).map((entry) => entry.harness ?? "")], "All harnesses", harnessName);
  const models = () => options([model(), ...(unfiltered()()?.models ?? []).filter((entry) => !harness() || entry.harness === harness()).map((entry) => entry.model ?? "")], "All models");
  return (
    <If when={host() || everywhere()} else={<Text class="text-sm text-muted-foreground">Usage is available from connected machines running a version of Koi that supports usage reports.</Text>}>
      <Section>
        <If when={several()}>
          <MenuRow label="Machine" accessibilityLabel="Usage machine" options={[{ id: "", label: "All machines" }, ...available().map(({ id, name }) => ({ id, label: name }))]}
            value={host()?.id ?? ""} onChange={(id) => batch(() => { machine.set(id); harness.set(""); model.set(""); })} />
        </If>
        <Row label="Dates" detail={rangeError() ? "Choose up to 366 days." : "UTC"}>
          <DatePicker
            range accessibilityLabel="Usage dates" dateFormat="%Y-%m-%d"
            value={[isoDay(range()[0]), isoDay(range()[1] - 1)]}
            presets={ranges}
            onChange={({ value }) => {
              if (!Array.isArray(value) || !value[0] || !value[1]) return;
              const from = Date.parse(value[0]) / dayMs;
              const to = Date.parse(value[1]) / dayMs + 1;
              const valid = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to > from && to - from <= 366;
              batch(() => {
                rangeError.set(!valid);
                if (valid) range.set([from, to]);
              });
            }}
            popupClass="rounded-(--radius-pane) border-(length:--hairline) border-border bg-popover p-3 text-popover-foreground shadow-md"
            contentClass="gap-2"
            presetsClass="gap-1"
            presetClass="rounded-(--radius-control) px-2 py-2 text-sm text-foreground hover:bg-hover"
            itemClass="rounded-(--radius-control) text-sm text-foreground hover:bg-hover selected:bg-primary selected:text-primary-foreground"
            trigger={<MenuTrigger label={`${shortDay(range()[0])} – ${shortDay(range()[1] - 1)}`} accessibilityLabel="Usage dates" chevron />}
          />
        </Row>
        <MenuRow label="Harness" accessibilityLabel="Usage harness" options={harnesses()} value={harness()} onChange={(value) => batch(() => { harness.set(value); model.set(""); })} />
        <MenuRow label="Model" accessibilityLabel="Usage model" options={models()} value={model()} onChange={model.set} searchLabel="Find a model" />
        <MenuRow label="Chart metric" options={metrics} value={metric()} onChange={metric.set} />
      </Section>
      <If when={current().error()}>{(error) => <Text class="text-sm text-destructive">{messageOf(error())}</Text>}</If>
      <If when={current().loading() && !current()()}><Text class="text-sm text-muted-foreground">Loading usage…</Text></If>
      <If when={current()()}>{(report) => (
        <>
          <If when={report().total.messages} else={<Text class="text-sm text-muted-foreground">No dated usage matches these filters.</Text>}>
            <Section title="Daily usage" action={<Button label="Refresh" onPress={() => { unfiltered().refetch(); if (current() !== unfiltered()) current().refetch(); }} />}>
              <View class="gap-4 p-3">
                <Figures figures={totalsFigures(report().total)} />
                <DailyUsage report={report()} from={range()[0]} to={range()[1]} metric={metric()} />
                <If when={totalsMix(report().total)}>{(mix) => <TokenMix mix={mix()} size="large" />}</If>
              </View>
            </Section>
            <Section title="By harness and model" detail={report().modelsTruncated ? "The totals include additional models." : undefined}>
              <Shares rows={modelShares(report().models.map((entry) => ({ ...entry, detail: entry.machine })))} unit={sharesUnit(report().models)} rowClass={rowClass} />
            </Section>
          </If>
          {/* Each machine's share of the sum, and every machine left out of it, with why. */}
          <If when={report().machines}>
            {(machines) => (
              <Section title="By machine" detail="Each machine counts what its sessions used, delegated tasks included.">
                <Shares
                  rows={machines().map((share) => ({
                    key: share.id,
                    label: share.name,
                    detail: share.reason === undefined ? undefined : `Not included · ${share.reason}`,
                    value: share.total?.totalTokens ?? 0,
                    amount: share.total ? amount(share.total) : "",
                  }))}
                  unit="of the tokens"
                  rowClass={rowClass}
                />
              </Section>
            )}
          </If>
        </>
      )}</If>
    </If>
  );
}
