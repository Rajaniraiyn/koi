// The files a tool call changes (Claude's Write and Edit, Codex's fileChange):
// for its diff, its row's "+12 −3", and its group's summary ("changed 2 files").
import { Text, View } from "nsh";
import type { ToolPart } from "../host/messages";

/** A file change a tool made: before and after, or a patch. */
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

/** The lines a change adds and removes: a patch's `+` and `-` lines, or what before and after do not share (their longest common run of lines, up to a size). */
export function lineCounts(change: FileChange) {
  if (change.patch !== undefined) {
    const lines = linesOf(change.patch).filter((line) => !line.startsWith("+++") && !line.startsWith("---"));
    return { added: lines.filter((line) => line.startsWith("+")).length, removed: lines.filter((line) => line.startsWith("-")).length };
  }
  const before = linesOf(change.oldValue);
  const after = linesOf(change.newValue);
  if (before.length * after.length > 1_000_000) return { added: after.length, removed: before.length };
  // The longest common subsequence's length, one row at a time.
  let row = new Array<number>(after.length + 1).fill(0);
  for (const line of before) {
    const next = [0];
    for (let j = 0; j < after.length; j++) next.push(line === after[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]));
    row = next;
  }
  const kept = row[after.length];
  return { added: after.length - kept, removed: before.length - kept };
}

/** A call's added and removed lines over all its files. */
export const countsOf = (part: ToolPart) =>
  changesOf(part).map(lineCounts).reduce((sum, each) => ({ added: sum.added + each.added, removed: sum.removed + each.removed }), { added: 0, removed: 0 });

/** "+12 −3", in the diff's colors. */
export const Counts = (props: { added: number; removed: number }) => (
  <View accessibilityLabel={`${props.added} added, ${props.removed} removed`} class="flex-row gap-1">
    <Text class="font-mono text-xs text-up">+{props.added}</Text>
    <Text class="font-mono text-xs text-down">−{props.removed}</Text>
  </View>
);
