// Usage across machines: each machine keeps and reports its own (a delegated task's tokens are on the machine that ran
// it, under its session there), so "All machines" is the sum of their reports, with every machine accounted for: one
// that answered adds its totals and says how much was its own; one that could not is listed with why, never dropped.
import type { UsageOverview } from "../host";
import type { UsageModel, UsageTotals } from "../host/session-store";

/** What one machine gave: its report, or why it is not included. */
export type MachineReport = { id: string; name: string } & ({ report: UsageOverview } | { reason: string });

/** A machine in the sum: its own totals, or why it is not included. */
export type MachineShare = { id: string; name: string; total?: UsageTotals; reason?: string };

/** A model's usage on one machine. */
export type MachineModel = UsageModel & { machine: string };

export type MergedUsage = Omit<UsageOverview, "models"> & { models: MachineModel[]; machines: MachineShare[] };

const counted = ["inputTokens", "outputTokens", "totalTokens", "cacheReadTokens", "cacheWriteTokens", "reasoningTokens", "costUsd"] as const;

/** The sum of `totals`: a count no machine reported stays unreported, rather than becoming 0. */
export function addTotals(...totals: UsageTotals[]): UsageTotals {
  const sum: UsageTotals = { messages: totals.reduce((messages, each) => messages + each.messages, 0) };
  for (const key of counted) {
    const reported = totals.flatMap((each) => (each[key] === undefined ? [] : [each[key]]));
    if (reported.length) sum[key] = reported.reduce((a, b) => a + b, 0);
  }
  return sum;
}

/** Sums the machines' reports: totals and days added (days by their bucket), models kept per machine (most reported
 * first), and every machine listed with its share or its reason, in the order given. */
export function mergeUsage(reports: MachineReport[]): MergedUsage {
  const answered = reports.flatMap((each) => ("report" in each ? [{ ...each, report: each.report }] : []));
  const days = new Map<number, UsageTotals[]>();
  for (const { report } of answered) for (const { day, total } of report.days) days.set(day, [...(days.get(day) ?? []), total]);
  return {
    total: addTotals(...answered.map(({ report }) => report.total)),
    days: [...days].sort(([a], [b]) => a - b).map(([day, totals]) => ({ day, total: addTotals(...totals) })),
    models: answered.flatMap(({ name, report }) => report.models.map((model) => ({ ...model, machine: name }))).sort((a, b) => b.messages - a.messages),
    modelsTruncated: answered.some(({ report }) => report.modelsTruncated),
    machines: reports.map((each) => ("report" in each ? { id: each.id, name: each.name, total: each.report.total } : { id: each.id, name: each.name, reason: each.reason })),
  };
}
