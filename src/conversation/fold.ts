// A turn's reply, folded: everything but its final words (calls, thoughts, interim narration, plan writes, and any steps
// that came after the words) goes into one log in time order, under a summary row ("Worked for 2m 10s · 6 steps"), as
// T3 Code does. The log opens directly under its summary; what stays out of it follows, in order. What stays out:
//   - the reply: each section's last words, with any words just before them that nothing foldable separates;
//   - what waits for the user: a call asking for approval (and the words just before it), a question not answered;
//   - a subagent still running (it outlives its turn);
//   - steers, each of which starts a section of its own with its own summary ("Continued · 3 steps").
// Plan writes become one log item, where the first was written, showing the latest plan. While the turn is live,
// the newest step (or every running one) shows as its `tail` under the reply while the log is closed.
// Unchanged items, blocks and sections are returned as in `before`, so a streamed word touches only its own view.
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import { startsSubagent, statusOf, subagentRun } from "../host/messages";
import { changesOf, lineCounts } from "./file-changes";
import { elapsed, stepsSaid } from "./runs";
import { atoms, isTool, type Step, type Steer, type Words } from "./segments";
import { type Plan, planIn } from "./todos";

export type Item = Words | { key: string; kind: "step"; step: Step } | { key: string; kind: "plan"; plan: Plan };
/** A run of folded items, drawn only while the section is open; or an item shown either way. */
export type Block = { key: string; kind: "log"; items: Item[] } | { key: string; kind: "shown"; item: Item };
/** What a section's log holds: tool calls (plan writes aside), failed and denied ones, thoughts, interim words. */
export type Facts = { steps: number; failed: number; denied: number; thoughts: number; said: number };
/** `key` is unique in the session (the disclosure store's); `first` is the turn's first section; `logged` counts its log's items. */
export type Section = { key: string; first: boolean; steer?: Steer; blocks: Block[]; facts: Facts; logged: number; tail: Item[] };
export type Files = { count: number; added: number; removed: number };
export type Fold = { sections: Section[]; files: Files };

const isPlanWrite = (step: Step) => step.type === "tool-TodoWrite" || step.type === "tool-update_plan";
const running = (part: ToolPart) => part.state === "input-streaming" || part.state === "input-available" || (part.state === "approval-responded" && part.approval.approved);
const denied = (part: ToolPart) => part.state === "output-denied" || (part.state === "approval-responded" && !part.approval.approved);

/** Shown whatever the fold: a call waiting for the user, or a subagent still running. */
function pinned(step: Step, message: AgentMessage, live: boolean) {
  if (!isTool(step)) return false;
  if (step.state === "approval-requested") return true;
  if (step.type === "tool-AskUserQuestion") return !step.state.startsWith("output-");
  if (!startsSubagent(step)) return false;
  const run = subagentRun([message], step.toolCallId);
  const status = run ? statusOf(run, live) : "done";
  return status === "running" || status === "background";
}

type Entry = { item: Item; message: AgentMessage; shown: boolean };

/** Splits the turn's atoms into sections at each steer, keyed in the session. */
function sectionsOf(turnKey: string, replies: readonly AgentMessage[], showReasoning: boolean) {
  const sections: { key: string; steer?: Steer; entries: Entry[] }[] = [{ key: turnKey, entries: [] }];
  for (const message of replies) {
    for (const atom of atoms(message.parts)) {
      // Calls are keyed by their id; words and thoughts by their place, which repeats from one reply to the next.
      const key = atom.kind === "step" && isTool(atom.step) ? atom.key : `${message.id}:${atom.key}`;
      if (atom.kind === "steer") sections.push({ key: `${turnKey}:${atom.key}`, steer: { ...atom, key }, entries: [] });
      else if (atom.kind === "text") sections.at(-1)?.entries.push({ item: { ...atom, key }, message, shown: false });
      else if (showReasoning || isTool(atom.step)) sections.at(-1)?.entries.push({ item: { key, kind: "step", step: atom.step }, message, shown: false });
    }
  }
  return sections;
}

/** The latest plan the turn wrote, and the key of its first plan write, where the plan sits in the log. */
function planOf(replies: readonly AgentMessage[]) {
  let first: string | undefined;
  let plan: Plan | undefined;
  for (const message of replies)
    for (const part of message.parts) {
      if (!("toolCallId" in part) || (part.type !== "tool-TodoWrite" && part.type !== "tool-update_plan")) continue;
      first ??= part.toolCallId;
      plan = planIn(part) ?? plan;
    }
  return first && plan ? { key: `plan:${first}`, first, plan } : undefined;
}

const filesOfPart = new WeakMap<AgentPart, { paths: string[]; added: number; removed: number }>();
/** A finished edit's paths and line counts, worked out once per part. */
function editOf(part: AgentPart) {
  let found = filesOfPart.get(part);
  if (!found) {
    const changes = "toolCallId" in part && part.state === "output-available" ? changesOf(part) : [];
    const counts = changes.map(lineCounts);
    found = { paths: changes.map((change) => change.path), added: counts.reduce((sum, each) => sum + each.added, 0), removed: counts.reduce((sum, each) => sum + each.removed, 0) };
    filesOfPart.set(part, found);
  }
  return found;
}

/** The files the turn's finished edits changed (a subagent's too), and their lines added and removed. */
export function filesOf(replies: readonly AgentMessage[]): Files {
  const paths = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const message of replies)
    for (const part of message.parts) {
      const edit = editOf(part);
      edit.paths.forEach((path) => paths.add(path));
      added += edit.added;
      removed += edit.removed;
    }
  return { count: paths.size, added, removed };
}

const sameItem = (a: Item, b: Item) =>
  a.kind === "text" ? b.kind === "text" && a.part === b.part : a.kind === "step" ? b.kind === "step" && a.step === b.step : b.kind === "plan" && a.plan === b.plan;
const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((each, index) => each === b[index]);
const sameFacts = (a: Facts, b: Facts) => a.steps === b.steps && a.failed === b.failed && a.denied === b.denied && a.thoughts === b.thoughts && a.said === b.said;

/** Reuses what `before` made for the same key while it is the same. */
function reuser(before: Fold | undefined) {
  const sections = new Map(before?.sections.map((section) => [section.key, section]));
  const blocks = new Map(before?.sections.flatMap((section) => section.blocks.map((block) => [block.key, block])));
  const items = new Map(before?.sections.flatMap((section) => [...section.tail, ...section.blocks.flatMap((block) => (block.kind === "log" ? block.items : [block.item]))].map((item) => [item.key, item])));
  return {
    item(next: Item) {
      const was = items.get(next.key);
      return was && sameItem(was, next) ? was : next;
    },
    block(next: Block) {
      const was = blocks.get(next.key);
      if (!was) return next;
      if (was.kind === "log" && next.kind === "log") return sameList(was.items, next.items) ? was : next;
      return was.kind === "shown" && next.kind === "shown" && was.item === next.item ? was : next;
    },
    section(next: Section) {
      const was = sections.get(next.key);
      const same = was && was.first === next.first && was.steer?.part === next.steer?.part && was.logged === next.logged && sameFacts(was.facts, next.facts) && sameList(was.blocks, next.blocks) && sameList(was.tail, next.tail);
      return was && same ? was : next;
    },
  };
}

/**
 * Folds the replies of the turn `turnKey`. `live` while it streams (its last section gets a tail); `showReasoning`
 * keeps thoughts; `hold` while the reader is up in the live turn, off its end: words shown in `before` stay shown, as
 * folding them would pull what they read from under them. They fold once the reader is back at the end or the turn ends.
 * Sections with nothing to show are left out, save the live one: its summary says the agent works.
 */
export function foldTurn(turnKey: string, replies: readonly AgentMessage[], options: { live: boolean; showReasoning: boolean; hold?: boolean }, before?: Fold): Fold {
  const reuse = reuser(before);
  const held = options.live && options.hold && before ? new Set(before.sections.flatMap((section) => section.blocks.flatMap((block) => (block.kind === "shown" ? [block.item.key] : [])))) : undefined;
  const plan = planOf(replies);
  const all = sectionsOf(turnKey, replies, options.showReasoning);
  const sections = all.flatMap((raw, index): Section[] => {
    const live = options.live && index === all.length - 1;
    // Plan writes: the first is the plan, the others go.
    const entries = raw.entries.flatMap((entry): Entry[] => {
      if (entry.item.kind !== "step" || !isPlanWrite(entry.item.step) || !isTool(entry.item.step)) return [entry];
      return plan && entry.item.step.toolCallId === plan.first ? [{ ...entry, item: { key: plan.key, kind: "plan", plan: plan.plan } }] : [];
    });
    const stays = entries.map((entry) => entry.item.kind === "step" && pinned(entry.item.step, entry.message, options.live));
    // The reply: the last words, and words before them up to anything that folds.
    const last = entries.findLastIndex((entry) => entry.item.kind === "text");
    for (let at = last; at >= 0 && (entries[at].item.kind === "text" || stays[at]); at--) if (entries[at].item.kind === "text") entries[at].shown = true;
    entries.forEach((entry, at) => {
      if (stays[at] || (entry.item.kind === "text" && held?.has(entry.item.key))) entry.shown = true;
      // The words just before a call waiting for approval say what it is for.
      const next = entries[at + 1]?.item;
      if (entry.item.kind === "text" && next?.kind === "step" && isTool(next.step) && next.step.state === "approval-requested") entry.shown = true;
    });

    // One log, first, so it opens directly under the summary: every folded item in time order, steps that came after
    // the reply too. What shows follows, in order.
    const folded = entries.filter((entry) => !entry.shown).map((entry) => reuse.item(entry.item));
    const blocks: Block[] = [];
    if (folded[0]) blocks.push({ key: `log:${folded[0].key}`, kind: "log", items: folded });
    for (const entry of entries) {
      if (!entry.shown) continue;
      const item = reuse.item(entry.item);
      blocks.push({ key: item.key, kind: "shown", item });
    }
    const facts: Facts = { steps: 0, failed: 0, denied: 0, thoughts: 0, said: 0 };
    for (const item of folded) {
      if (item.kind === "text") facts.said++;
      else if (item.kind === "step" && !isTool(item.step)) facts.thoughts++;
      else if (item.kind === "step" && isTool(item.step)) {
        facts.steps++;
        if (item.step.state === "output-error") facts.failed++;
        if (denied(item.step)) facts.denied++;
      }
    }
    const logged = folded.length;

    // The tail: every running call, else the newest step when nothing came after it.
    const busy = folded.filter((item) => item.kind === "step" && isTool(item.step) && running(item.step));
    const newest = entries.at(-1);
    const tail = !live ? [] : busy.length ? busy : newest && !newest.shown && newest.item.kind === "step" ? [newest.item] : [];

    if (!live && !raw.steer && !blocks.length) return [];
    return [reuse.section({ key: raw.key, first: index === 0, steer: raw.steer, blocks: blocks.map(reuse.block), facts, logged, tail: tail.map(reuse.item) })];
  });
  if (options.live && !sections.length) sections.push(reuse.section({ key: turnKey, first: true, blocks: [], facts: { steps: 0, failed: 0, denied: 0, thoughts: 0, said: 0 }, logged: 0, tail: [] }));
  const files = filesOf(replies);
  const same = before && sameList(before.sections, sections) && before.files.count === files.count && before.files.added === files.added && before.files.removed === files.removed;
  return before && same ? before : { sections, files };
}

/** What a summary row says: `clause` first, then `detail` (muted) and `failed` (in the destructive tone); `sentence` is all of it. */
export type Summary = { clause: string; detail: string[]; failed?: string; sentence: string };

/**
 * A section's summary. `live` and `waiting` for the running turn's last section; `seconds` into the turn;
 * `durationMs` the turn's when it is known and has one section; `compact` keeps only what matters most.
 */
export function summaryLine(facts: Facts, options: { first: boolean; live?: boolean; waiting?: boolean; seconds?: number; durationMs?: number; compact?: boolean }): Summary {
  // Under a second says nothing worth reading ("for 0s").
  const seconds = Math.round((options.durationMs ?? 0) / 1000);
  const took = seconds > 0 ? ` for ${elapsed(seconds)}` : "";
  const clause = options.live
    ? options.waiting
      ? "Waiting for you"
      : `Working for ${elapsed(options.seconds ?? 0)}`
    : !options.first
      ? "Continued"
      : !facts.steps && (facts.thoughts || facts.said)
        ? `Thought${took}`
        : `Worked${took}`;
  const detail = [...(facts.steps ? [stepsSaid(facts.steps)] : []), ...(facts.denied && !options.compact ? [`${facts.denied} denied`] : [])];
  const failed = facts.failed ? `${facts.failed} failed` : undefined;
  return { clause, detail, failed, sentence: [clause, ...detail, ...(failed ? [failed] : [])].join(" · ") };
}
