// The sidebar's list as data: machine → workspace → session flattened into the lines a virtualized `List` shows, each
// keyed for good, with the indices of the workspace headings that stick while their sessions scroll under them.
//
// A line carries what it shows and the space that follows it (`after`), so the list's rhythm is the data's: a few
// points between the lines of a group, a group's step after its last line, a section's after a machine. A line whose
// fields did not change keeps its object between two readings (`keep`), so the list rebinds only the cells that did.
import { signal } from "nsh";
import { scratchPath, type Host, type SessionInfo } from "../host";
import type { NewDraft } from "../composer/drafts";
import type { MachineEntry } from "../sync/machine";
import { isCollapsed, placeKey, search } from "../app/nav";
import { nameOf } from "../lib/path";
import { connected } from "./machine";
import { draftsByWorkspace, matchingSessionsByWorkspace, type SessionState, stateOf, urgency } from "./model";

/** What follows a line: the rows' gap, a group's (workspaces), a section's (machines), nothing (the list's end). */
export type After = "row" | "group" | "section" | "end";

/** A folded heading's summary: its lines' most urgent state, how many there are, how many are drafts. */
export type Fold = { state: SessionState; count: number; drafts: number };

export type Line =
  | { kind: "machine"; key: string; machine: MachineEntry; open: boolean; fold?: Fold; after: After }
  | { kind: "status"; key: string; machine: MachineEntry; after: After }
  | { kind: "workspace"; key: string; host: Host; path: string; scratch: boolean; name: string; open: boolean; fold?: Fold; after: After }
  | { kind: "draft"; key: string; draft: NewDraft; after: After }
  | { kind: "session"; key: string; host: Host; session: SessionInfo; state: SessionState; after: After }
  | { kind: "more"; key: string; place: string; hidden: number; all: boolean; after: After }
  | { kind: "empty"; key: string; host: Host; after: After }
  | { kind: "note"; key: string; text: string; after: After };

export type LineKind = Line["kind"];

/** Sessions a workspace lists before "Show N more". */
export const shownAtFirst = 6;

/** The workspaces showing every session ("Show N more" pressed), by `placeKey`: the list's data, not a cell's, since
 * cells are reused for other lines. */
const shownAll = signal<ReadonlySet<string>>(new Set());
export const showsAll = (place: string) => shownAll().has(place);
export const toggleShowAll = (place: string) =>
  shownAll.update((all) => {
    const next = new Set(all);
    if (!next.delete(place)) next.add(place);
    return next;
  });

/** The most urgent state among `sessions`, for a folded heading. */
const mostUrgent = (host: Host, sessions: readonly SessionInfo[]): SessionState => urgency.find((state) => sessions.some((session) => stateOf(host, session) === state)) ?? "idle";

/** Spaces from the least to the most. */
const rank: readonly After[] = ["row", "group", "section", "end"];

export type Lines = { lines: Line[]; sticky: number[] };

/**
 * The lines of `machines`, top to bottom. `named` names a machine even when it is the only one (previews); otherwise a
 * machine is named when there are several, when it cannot be reached, or when it is folded.
 */
export function linesOf(machines: readonly MachineEntry[], named = false): Lines {
  const searching = !!search().trim();
  const several = named || machines.length > 1;
  const lines: Line[] = [];
  const sticky: number[] = [];
  /** The previous line closes its group or section with the larger of what it had and `after`. */
  const close = (after: After) => {
    const last = lines.at(-1);
    if (!last) return;
    if (rank.indexOf(after) > rank.indexOf(last.after)) last.after = after;
  };
  for (const machine of machines) {
    close("section");
    const key = `machine:${machine.id}`;
    const open = searching || !isCollapsed(key);
    const host = machine.state.host;
    const reached = connected(machine.state);
    if (several || !reached || !open) {
      const sessions = host?.sessions() ?? [];
      const fold = !open && host ? { state: mostUrgent(host, sessions), count: sessions.length, drafts: 0 } : undefined;
      lines.push({ kind: "machine", key, machine, open, fold, after: "row" });
    }
    if (!reached) lines.push({ kind: "status", key: `status:${machine.id}`, machine, after: "row" });
    if (!open || !host) continue;
    workspacesOf(host, searching, lines, sticky, close);
  }
  close("end");
  if (searching && !lines.some((line) => line.kind === "session" || line.kind === "draft")) {
    lines.push({ kind: "note", key: "note:no-match", text: `No sessions match “${search().trim()}”`, after: "end" });
  }
  return { lines, sticky };
}

function workspacesOf(host: Host, searching: boolean, lines: Line[], sticky: number[], close: (after: After) => void) {
  const scratch = scratchPath(host.home);
  const drafts = draftsByWorkspace(host);
  const matching = matchingSessionsByWorkspace(host);
  const paths = host.workspaces();
  const hasScratch = host.sessions().some((session) => session.workspace === scratch) || !!drafts.get(scratch)?.length;
  const places = hasScratch ? [...paths, scratch] : paths;
  for (const path of places) {
    const sessions = matching.get(path) ?? [];
    const waiting = drafts.get(path) ?? [];
    if (searching && !sessions.length && !waiting.length) continue;
    close("group");
    const place = placeKey(host, path);
    const open = searching || !isCollapsed(place);
    const isScratch = path === scratch;
    sticky.push(lines.length);
    lines.push({
      kind: "workspace",
      key: `workspace:${place}`,
      host,
      path,
      scratch: isScratch,
      name: isScratch ? "No workspace" : nameOf(path),
      open,
      fold: open ? undefined : { state: mostUrgent(host, sessions), count: sessions.length + waiting.length, drafts: waiting.length },
      after: "row",
    });
    if (!open) continue;
    for (const draft of waiting) lines.push({ kind: "draft", key: `draft:${host.id}\n${draft.key}`, draft, after: "row" });
    const all = searching || showsAll(place);
    for (const session of all ? sessions : sessions.slice(0, shownAtFirst)) {
      lines.push({ kind: "session", key: `session:${placeKey(host, session.id)}`, host, session, state: stateOf(host, session), after: "row" });
    }
    if (!searching && sessions.length > shownAtFirst) {
      lines.push({ kind: "more", key: `more:${place}`, place, hidden: sessions.length - shownAtFirst, all, after: "row" });
    }
  }
  if (host.connected?.() !== false && !paths.length && !hasScratch && !searching) {
    close("group");
    lines.push({ kind: "empty", key: `empty:${host.id}`, host, after: "row" });
  }
}

/** Whether two lines show the same: the same fields, each the same value (a session's info is replaced when it
 * changes, so identity is its equality). */
function same(one: Line, other: Line) {
  const theirs = new Map(Object.entries(other));
  const ours = Object.entries(one);
  const folds = sameFold("fold" in one ? one.fold : undefined, "fold" in other ? other.fold : undefined);
  return folds && ours.length === theirs.size && ours.every(([name, value]) => name === "fold" || theirs.get(name) === value);
}
const sameFold = (a?: Fold, b?: Fold) => a === b || (!!a && !!b && a.state === b.state && a.count === b.count && a.drafts === b.drafts);

/** `next`, with each line that shows what it showed in `previous` kept as that object, so its cell is not rebound. */
export function keep(previous: Lines | undefined, next: Lines): Lines {
  if (!previous) return next;
  const before = new Map(previous.lines.map((line) => [line.key, line]));
  const lines = next.lines.map((line) => {
    const was = before.get(line.key);
    return was && same(was, line) ? was : line;
  });
  const unchanged = lines.length === previous.lines.length && lines.every((line, index) => line === previous.lines[index]);
  const stuck = next.sticky.length === previous.sticky.length && next.sticky.every((at, index) => at === previous.sticky[index]);
  return unchanged && stuck ? previous : { lines, sticky: stuck ? previous.sticky : next.sticky };
}
