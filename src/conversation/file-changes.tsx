// What a tool call changed in files: its changes, their line counts, and quoting a diff's lines into the composer.
import { Text, View } from "nsh";
import type { DiffLineRange, DiffSide } from "nsh/base";
import type { Host } from "../host";
import type { ToolPart } from "../host/messages";
import { draftOf, newDraftKey, setDraft } from "../composer/drafts";
import { requestComposerFocus } from "../lib/focus";
import { IconButton } from "../ui/button";
import * as icon from "../ui/icon";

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

/** Lines added and removed; a side with none says nothing ("+12", not "+12 −0"). */
export const Counts = (props: { added: number; removed: number }) => (
  <View accessibilityLabel={`${props.added} added, ${props.removed} removed`} class="shrink-0 flex-row gap-1">
    <If when={props.added || !props.removed}><Text class="font-mono text-xs text-up">+{props.added}</Text></If>
    <If when={props.removed}><Text class="font-mono text-xs text-down">−{props.removed}</Text></If>
  </View>
);

/** A line a diff shows of one side: its file, its number there when known (a patch's hunks say it; a tool's before and
 * after are excerpts of the file), and its text. */
export type SideLine = { path: string; number?: number; text: string };

const unprefixed = (name: string) => name.replace(/^[ab]\//, "");

/**
 * The lines of `side` of `patch` as a DiffView counts them (`DiffLineRange`'s lines from 0): every file's hunks' lines
 * in turn, context and deleted lines for the old side, context and added for the new, each with its number in its file.
 */
export function patchLines(patch: string, side: DiffSide): SideLine[] {
  const lines: SideLine[] = [];
  let [from, path] = ["", ""];
  let [number, left, otherLeft] = [0, 0, 0];
  for (const line of linesOf(patch)) {
    if (left > 0 || otherLeft > 0) {
      // An empty line is a context line whose space was trimmed.
      const mark = line[0] ?? " ";
      if (mark === "\\") continue;
      const mine = mark === " " || mark === (side === "old" ? "-" : "+");
      const theirs = mark === " " || mark === (side === "old" ? "+" : "-");
      if (mine) {
        lines.push({ path, number: number++, text: line.slice(1) });
        left--;
      }
      if (theirs) otherLeft--;
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      const [start, count, otherCount] = side === "old" ? [hunk[1], hunk[2], hunk[4]] : [hunk[3], hunk[4], hunk[2]];
      [left, otherLeft] = [Number(count ?? 1), Number(otherCount ?? 1)];
      // A side with no lines in a hunk is numbered from the line before it (`-0,0`).
      number = left ? Number(start) : Number(start) + 1;
    } else if (line.startsWith("--- ")) from = line.slice(4);
    else if (line.startsWith("+++ ")) path = unprefixed(line.slice(4) === "/dev/null" ? from : line.slice(4));
  }
  return lines;
}

/** The lines of `side` of `change`: its patch's, else its before or after text's (an excerpt: no numbers). */
export const sideLines = (change: FileChange, side: DiffSide): SideLine[] =>
  change.patch !== undefined
    ? patchLines(change.patch, side)
    : linesOf(side === "old" ? change.oldValue : change.newValue).map((text) => ({ path: change.path, text }));

/** A fence longer than any run of backticks in `text`. */
const fenceFor = (text: string) => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((run) => run[0].length + 1)));

/** `lines` as Markdown to quote in a prompt: per file, its path and line numbers (`src/a.ts:12-20`), then the code. */
export function quoteOf(lines: SideLine[], side: DiffSide) {
  const runs: SideLine[][] = [];
  for (const line of lines) {
    const run = runs.at(-1);
    if (run?.[0].path === line.path) run.push(line);
    else runs.push([line]);
  }
  return runs
    .map((run) => {
      const [first, last] = [run[0], run[run.length - 1]];
      const numbers = first.number === undefined ? "" : last.number === first.number ? `:${first.number}` : `:${first.number}-${last.number}`;
      const code = run.map((line) => line.text).join("\n");
      const fence = fenceFor(code);
      const language = /\.(\w+)$/.exec(first.path)?.[1] ?? "";
      return `\`${first.path}${numbers}\`${side === "old" ? " (before the change)" : ""}\n${fence}${language}\n${code}\n${fence}`;
    })
    .join("\n\n");
}

/** Where quoted lines go: the composer of the session shown with the diff, else of its new session (`draft`). */
export type QuoteTarget = { host: Host; workspace: string; session?: string; draft?: string };

/** Adds `quote` to the target's draft, after what is typed there, and takes the composer to it. */
export function quoteInComposer(target: QuoteTarget, quote: string) {
  const key = target.session ?? (target.draft === undefined ? undefined : newDraftKey(target.draft));
  if (key === undefined) return;
  const typed = draftOf(target.host, key).trimEnd();
  setDraft(target.host, key, `${typed ? `${typed}\n\n` : ""}${quote}\n`, target.session ? undefined : target.workspace);
  requestComposerFocus();
}

/**
 * A DiffView's control beside the lines selected on its numbers (or the line the pointer is over), quoting them into
 * the composer (`renderAddAnnotation`): the review comment of Koi's diffs is a prompt to the agent. `lines` gives a
 * side's lines as the view counts them.
 */
export const quoteControl = (target: () => QuoteTarget | undefined, lines: (side: DiffSide) => SideLine[]) => (range: DiffLineRange) => (
  <IconButton
    kind="chip"
    icon={icon.quote}
    label={range.end > range.start ? `Quote ${range.end - range.start + 1} lines in the prompt` : "Quote this line in the prompt"}
    onPress={() => {
      const to = target();
      if (to) quoteInComposer(to, quoteOf(lines(range.side).slice(range.start, range.end + 1), range.side));
    }}
  />
);
