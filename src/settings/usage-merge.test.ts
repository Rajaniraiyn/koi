import { expect, test } from "nsh/test";
import { addTotals, mergeUsage } from "./usage-merge";

const studio = {
  id: "studio",
  name: "Studio",
  report: {
    total: { messages: 3, totalTokens: 12_000, inputTokens: 10_000, costUsd: 0.12 },
    days: [{ day: 20_000, total: { messages: 2, totalTokens: 9_000, costUsd: 0.12 } }, { day: 20_002, total: { messages: 1, totalTokens: 3_000 } }],
    models: [{ messages: 3, harness: "codex", model: "gpt-example", totalTokens: 12_000, costUsd: 0.12 }],
    modelsTruncated: false,
  },
};
const laptop = {
  id: "laptop",
  name: "Laptop",
  report: {
    total: { messages: 5, totalTokens: 7_000, reasoningTokens: 400 },
    days: [{ day: 20_001, total: { messages: 1, totalTokens: 1_000 } }, { day: 20_000, total: { messages: 4, totalTokens: 6_000, reasoningTokens: 400 } }],
    models: [{ messages: 5, harness: "codex", model: "gpt-example", totalTokens: 7_000 }],
    modelsTruncated: true,
  },
};

test("totals add what any machine reported and leave unreported counts unreported", () => {
  expect(addTotals({ messages: 1, totalTokens: 5 }, { messages: 2, costUsd: 0.5 })).toEqual({ messages: 3, totalTokens: 5, costUsd: 0.5 });
  expect(addTotals()).toEqual({ messages: 0 });
});

test("all machines sum their totals and their days by day, keeping each machine's models and share", () => {
  const merged = mergeUsage([studio, laptop]);
  expect(merged.total).toEqual({ messages: 8, totalTokens: 19_000, inputTokens: 10_000, reasoningTokens: 400, costUsd: 0.12 });
  expect(merged.days).toEqual([
    { day: 20_000, total: { messages: 6, totalTokens: 15_000, reasoningTokens: 400, costUsd: 0.12 } },
    { day: 20_001, total: { messages: 1, totalTokens: 1_000 } },
    { day: 20_002, total: { messages: 1, totalTokens: 3_000 } },
  ]);
  // The same model on two machines stays two rows, each on its machine, most reported first.
  expect(merged.models.map(({ machine, messages }) => [machine, messages])).toEqual([["Laptop", 5], ["Studio", 3]]);
  expect(merged.modelsTruncated).toBe(true);
  expect(merged.machines).toEqual([
    { id: "studio", name: "Studio", total: studio.report.total },
    { id: "laptop", name: "Laptop", total: laptop.report.total },
  ]);
});

test("a machine that could not answer is listed with why, and adds nothing", () => {
  const merged = mergeUsage([studio, { id: "mini", name: "Mini", reason: "Offline" }]);
  expect(merged.total).toEqual(studio.report.total);
  expect(merged.machines[1]).toEqual({ id: "mini", name: "Mini", reason: "Offline" });
  expect(mergeUsage([{ id: "mini", name: "Mini", reason: "Offline" }]).total).toEqual({ messages: 0 });
});
