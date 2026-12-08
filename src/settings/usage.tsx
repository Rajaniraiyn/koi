import { computed, signal, Text, View } from "nsh";
import { DatePicker } from "nsh/base";
import { Bar, Dot, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { hosts } from "../app/machines";
import { compact, dollars, UsageCounts } from "../conversation/usage";
import type { UsageOverview } from "../host";
import { agents, isAgent } from "../host/agents";
import { queries } from "../host/queries";
import { messageOf } from "../lib/errors";
import { Button } from "../ui/button";
import { MenuTrigger } from "../ui/menu";
import { MenuRow, Row, Section } from "./parts";

const dayMs = 86_400_000;
const isoDay = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
const displayDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const shortDay = (day: number) => displayDate.format(new Date(day * dayMs));
const harnessName = (id?: string) => id && isAgent(id) ? agents[id].label : id ?? "Unknown harness";
const options = (values: string[], all: string, title: (id: string) => string = (id) => id) =>
  [{ id: "", label: all }, ...[...new Set(values.filter(Boolean))].sort().map((id) => ({ id, label: title(id) }))];
const metrics = [{ id: "tokens", label: "Tokens" }, { id: "cost", label: "Reported cost" }] as const;
type Metric = (typeof metrics)[number]["id"];

function DailyUsage(props: { report: UsageOverview; from: number; to: number; metric: Metric }) {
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
  const pointLabel = () => {
    const row = rows()[hover() ?? -1];
    return row ? `${shortDay(row.day)} · ${row.value === undefined ? "No report" : valueLabel(row.value)}` : undefined;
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
          tooltipContent={<Text class="rounded-(--radius-control) bg-popover px-2 py-1 text-xs text-foreground">{pointLabel()}</Text>}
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
    </If>
  );
}

export function Usage() {
  const today = Math.floor(Date.now() / dayMs);
  const ranges = [7, 30, 90, 365].map((days) => ({
    label: `Last ${days} days`, value: [isoDay(today - days + 1), isoDay(today)] as [string, string],
  }));
  const range = signal<[number, number]>([today - 29, today + 1]);
  const rangeError = signal(false);
  const machine = signal("");
  const harness = signal("");
  const model = signal("");
  const metric = signal<Metric>("tokens");
  const available = computed(() => hosts().filter((host) => host.usageOverview));
  const host = () => available().find((each) => each.id === machine()) ?? available()[0];
  const all = queries.usageOverview(() => {
    const selected = host();
    return selected ? [selected, ...range(), "", ""] : undefined;
  });
  const filtered = queries.usageOverview(() => {
    const selected = host();
    return selected && (harness() || model()) ? [selected, ...range(), harness(), model()] : undefined;
  });
  const current = () => harness() || model() ? filtered : all;
  const harnesses = () => options([harness(), ...(all()?.models ?? []).map((entry) => entry.harness ?? "")], "All harnesses", harnessName);
  const models = () => options([model(), ...(all()?.models ?? []).filter((entry) => !harness() || entry.harness === harness()).map((entry) => entry.model ?? "")], "All models");
  return (
    <If when={host()} else={<Text class="text-sm text-muted-foreground">Usage is available from connected machines running a version of Koi that supports usage reports.</Text>}>
      <Section>
        <If when={available().length > 1}>
          <MenuRow label="Machine" options={available().map(({ id, name }) => ({ id, label: name }))} value={host()?.id ?? ""}
            onChange={(id) => { machine.set(id); harness.set(""); model.set(""); }} />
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
              rangeError.set(!valid);
              if (valid) range.set([from, to]);
            }}
            popupClass="rounded-(--radius-pane) border-(length:--hairline) border-border bg-popover p-3 shadow-md"
            contentClass="gap-2"
            presetsClass="gap-1"
            presetClass="rounded-(--radius-control) px-2 py-2 text-sm text-foreground hover:bg-hover"
            itemClass="rounded-(--radius-control) text-sm text-foreground hover:bg-hover selected:bg-primary selected:text-primary-foreground"
            trigger={<MenuTrigger label={`${shortDay(range()[0])} – ${shortDay(range()[1] - 1)}`} accessibilityLabel="Usage dates" chevron />}
          />
        </Row>
        <MenuRow label="Harness" accessibilityLabel="Usage harness" options={harnesses()} value={harness()} onChange={(value) => { harness.set(value); model.set(""); }} />
        <MenuRow label="Model" accessibilityLabel="Usage model" options={models()} value={model()} onChange={model.set} searchLabel="Find a model" />
        <MenuRow label="Chart metric" options={metrics} value={metric()} onChange={metric.set} />
      </Section>
      <If when={current().error()}>{(error) => <Text class="text-sm text-destructive">{messageOf(error())}</Text>}</If>
      <If when={current().loading() && !current()()}><Text class="text-sm text-muted-foreground">Loading usage…</Text></If>
      <If when={current()()}>{(report) => (
        <If when={report().total.messages} else={<Text class="text-sm text-muted-foreground">No dated usage matches these filters.</Text>}>
          <Section title="Daily usage" action={<Button label="Refresh" onPress={() => { all.refetch(); if (current() === filtered) filtered.refetch(); }} />}>
            <View class="gap-3 p-3">
              <DailyUsage report={report()} from={range()[0]} to={range()[1]} metric={metric()} />
              <UsageCounts counts={report().total} />
            </View>
          </Section>
          <Section title="By harness and model" detail={report().modelsTruncated ? "The totals include additional models." : undefined}>
            <Each of={report().models} key={(entry) => JSON.stringify([entry.harness, entry.model])}>
              {(entry) => (
                <Row label={entry().model ?? "Unknown model"} detail={harnessName(entry().harness)}>
                  <Text class="text-sm text-muted-foreground tabular-nums">{[
                    entry().totalTokens === undefined ? undefined : `${compact(entry().totalTokens!)} tokens`,
                    entry().costUsd === undefined ? undefined : dollars(entry().costUsd!),
                  ].filter(Boolean).join(" · ") || `${entry().messages} reports`}</Text>
                </Row>
              )}
            </Each>
          </Section>
        </If>
      )}</If>
    </If>
  );
}
