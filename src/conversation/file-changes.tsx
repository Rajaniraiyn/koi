import { Text, View } from "nsh";
import type { ToolPart } from "../host/messages";

export type FileChange = { path: string; oldValue?: string; newValue?: string; patch?: string };

export function changesOf(part: ToolPart): FileChange[] {
  switch (part.type) {
    case "tool-write":
      return [{ path: part.input?.file_path ?? "", oldValue: "", newValue: part.input?.content }];
    case "tool-edit":
      return [{ path: part.input?.file_path ?? "", oldValue: part.input?.old_string, newValue: part.input?.new_string }];
    case "tool-fileChange":
      return (part.input?.changes ?? []).map((change) => ({ path: change?.path ?? "", patch: `--- a/${change?.path}\n+++ b/${change?.path}\n${change?.diff ?? ""}` }));
    default:
      return [];
  }
}

const linesOf = (text?: string) => (text ? text.replace(/\n$/, "").split("\n") : []);

/** Lines added and removed: from a patch, else from before/after (approximate beyond a size). */
export function lineCounts(change: FileChange) {
  if (change.patch !== undefined) {
    let added = 0;
    let removed = 0;
    for (const line of linesOf(change.patch)) {
      if (line.startsWith("+++") || line.startsWith("---")) continue;
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
    }
    return { added, removed };
  }
  const before = linesOf(change.oldValue);
  const after = linesOf(change.newValue);
  if (before.length * after.length > 1_000_000) return { added: after.length, removed: before.length };
  // Longest common subsequence length, one row at a time.
  let row = new Array<number>(after.length + 1).fill(0);
  for (const line of before) {
    const next = [0];
    for (let j = 0; j < after.length; j++) next.push(line === after[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]));
    row = next;
  }
  const kept = row[after.length];
  return { added: after.length - kept, removed: before.length - kept };
}

const counted = new WeakMap<ToolPart, { added: number; removed: number }>();

/** The lines a finished call added and removed, worked out once per part (the diff is quadratic in the lines). */
export function countsOf(part: ToolPart) {
  const known = counted.get(part);
  if (known) return known;
  const total = changesOf(part).map(lineCounts).reduce((sum, each) => ({ added: sum.added + each.added, removed: sum.removed + each.removed }), { added: 0, removed: 0 });
  counted.set(part, total);
  return total;
}

export const Counts = (props: { added: number; removed: number }) => (
  <View accessibilityLabel={`${props.added} added, ${props.removed} removed`} class="flex-row gap-1">
    <Text class="font-mono text-xs text-up">+{props.added}</Text>
    <Text class="font-mono text-xs text-down">−{props.removed}</Text>
  </View>
);
