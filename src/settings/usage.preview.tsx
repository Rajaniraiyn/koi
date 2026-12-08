// Test app: the Usage page over several machines: two that report usage, one offline and one whose Koi keeps no
// reports, so All machines sums two and lists the other two as not included. Echo hosts only, never a real agent.
import { previewHost } from "../preview";
import { mount, Scroll } from "nsh";
import type { UsageOverview } from "../host";
import { inputListeners } from "../lib/input";
import { entryOf } from "../sidebar/machine";
import type { MachineEntry } from "../sync/machine";
import { Usage } from "./usage";

const today = Math.floor(Date.now() / 86_400_000);
const reporting = (name: string, tokens: number, costUsd?: number) => {
  const host = previewHost({ name });
  const total = { messages: 1, totalTokens: tokens, costUsd };
  const report: UsageOverview = { total, days: [{ day: today - 1, total }], models: [{ ...total, harness: "codex", model: "gpt-example" }], modelsTruncated: false };
  host.usageOverview = async () => report;
  return entryOf(host, "koi");
};
const silent = previewHost({ name: "Old" });
silent.usageOverview = undefined;

const machines: MachineEntry[] = [
  reporting("Studio", 12_000, 0.12),
  reporting("Laptop", 7_000),
  { id: "mini", kind: "koi", name: "Mini", state: { error: "Connection refused" } },
  entryOf(silent, "koi"),
];

mount(() => (
  <Scroll class="flex-1 bg-background" contentClass="gap-4 p-4" {...inputListeners}>
    <Usage machines={() => machines} />
  </Scroll>
));
