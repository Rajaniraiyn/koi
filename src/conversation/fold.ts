// A turn's activity stays in time order. Consecutive steps can be hidden together, while narration, approvals and
// background subagents stay visible. Steers start new sections. Unchanged rows keep their identity while streaming.
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import { startsSubagent, statusOf, subagentRun } from "../host/messages";
import type { Activity } from "../theme/preferences";
import { changesOf, countsOf } from "./file-changes";
import { elapsed, stepsSaid } from "./runs";
import { atoms, isTool, type Step, type Steer, type Words } from "./segments";
import { type Plan, planIn } from "./todos";

export type Item = Words | { key: string; kind: "step"; step: Step } | { key: string; kind: "plan"; plan: Plan };
/** A run of folded items, drawn only while the section is open; or an item shown either way. */
export type Block = { key: string; kind: "log"; items: Item[] } | { key: string; kind: "shown"; item: Item };
/** What a section's log holds: tool calls (plan writes aside), failed and denied ones, and thoughts. */
type Facts = { steps: number; failed: number; denied: number; thoughts: number };
/** `key` is unique in the session (the disclosure store's); `first` is the turn's first section; `logged` counts its log's items. */
export type Section = { key: string; first: boolean; steer?: Steer; blocks: Block[]; facts: Facts; logged: number };
export type Files = { count: number; added: number; removed: number };
export type Fold = { sections: Section[]; files: Files };

const isPlanWrite = (step: Step) => step.type === "tool-TodoWrite" || step.type === "tool-update_plan";
/** A call in flight: its input streams or waits to run, or the user approved it and it runs. */
export const running = (part: ToolPart) => part.state === "input-streaming" || part.state === "input-available" || (part.state === "approval-responded" && part.approval.approved);
const denied = (part: ToolPart) => part.state === "output-denied" || (part.state === "approval-responded" && !part.approval.approved);

function problem(step: ToolPart) {
  if (step.state === "output-error" || denied(step)) return true;
  if (step.type !== "tool-bash" || step.state !== "output-available") return false;
  const out = step.output;
  return !!out && typeof out === "object" && (!!out.exitCode || ("output" in out ? out.status === "failed" : out.interrupted));
}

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

type Entry = { item: Item; message: AgentMessage };

/** Splits the turn's atoms into sections at each steer, keyed in the session. */
function sectionsOf(turnKey: string, replies: readonly AgentMessage[], showReasoning: boolean) {
  const sections: { key: string; steer?: Steer; entries: Entry[] }[] = [{ key: turnKey, entries: [] }];
  for (const message of replies) {
    for (const atom of atoms(message.parts)) {
      // Calls are keyed by their id; words and thoughts by their place, which repeats from one reply to the next.
      const key = atom.kind === "step" && isTool(atom.step) ? atom.key : `${message.id}:${atom.key}`;
      if (atom.kind === "steer") sections.push({ key: `${turnKey}:${atom.key}`, steer: { ...atom, key }, entries: [] });
      else if (atom.kind === "text") sections.at(-1)?.entries.push({ item: { ...atom, key }, message });
      else if (showReasoning || isTool(atom.step)) sections.at(-1)?.entries.push({ item: { key, kind: "step", step: atom.step }, message });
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
    const edit = "toolCallId" in part && part.state === "output-available" ? part : undefined;
    found = { paths: edit ? changesOf(edit).map((change) => change.path) : [], ...(edit ? countsOf(edit) : { added: 0, removed: 0 }) };
    filesOfPart.set(part, found);
  }
  return found;
}

/** The files the turn's finished edits changed (a subagent's too), and their lines added and removed. */
function filesOf(replies: readonly AgentMessage[]): Files {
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
const sameFacts = (a: Facts, b: Facts) => a.steps === b.steps && a.failed === b.failed && a.denied === b.denied && a.thoughts === b.thoughts;

/** Reuses what `before` made for the same key while it is the same. */
function reuser(before: Fold | undefined) {
  const sections = new Map(before?.sections.map((section) => [section.key, section]));
  const blocks = new Map(before?.sections.flatMap((section) => section.blocks.map((block) => [block.key, block])));
  const items = new Map(before?.sections.flatMap((section) => section.blocks.flatMap((block) => (block.kind === "log" ? block.items : [block.item])).map((item) => [item.key, item])));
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
      const same = was && was.first === next.first && was.steer?.part === next.steer?.part && was.logged === next.logged && sameFacts(was.facts, next.facts) && sameList(was.blocks, next.blocks);
      return was && same ? was : next;
    },
  };
}

/** Groups activity in place; the live section exists even before the harness emits its first part. */
export function foldTurn(turnKey: string, replies: readonly AgentMessage[], options: { live: boolean; showReasoning: boolean; activity?: Activity }, before?: Fold): Fold {
  const reuse = reuser(before);
  const activity = options.activity ?? "full";
  const full = activity === "full";
  const plan = full ? planOf(replies) : undefined;
  // In Zen, reasoning still separates passages even though it is hidden.
  const all = sectionsOf(turnKey, replies, (full && options.showReasoning) || activity === "zen");
  const sections = all.flatMap((raw, index): Section[] => {
    const live = options.live && index === all.length - 1;
    const blocks: Block[] = [];
    const facts: Facts = { steps: 0, failed: 0, denied: 0, thoughts: 0 };
    let logged = 0;
    // A steer ends the previous section. Keep its last passage as well as the turn's final one.
    const lastText = activity === "zen" && !live ? raw.entries.findLastIndex(({ item }) => item.kind === "text") : -1;
    const finalReply = raw.entries[lastText]?.message;
    const beforeLastText = finalReply ? raw.entries.findLastIndex(({ item, message }, at) => at < lastText && (item.kind !== "text" || message !== finalReply)) : -1;
    for (const [at, entry] of raw.entries.entries()) {
      let item = entry.item;
      if (activity === "zen" && item.kind === "text" && (at <= beforeLastText || at > lastText)) continue;
      const always = item.kind === "step" && pinned(item.step, entry.message, options.live);
      if (!full && item.kind === "step" && !always && !(isTool(item.step) && (problem(item.step) || (activity === "failures" && live && running(item.step))))) continue;
      if (item.kind === "step" && isPlanWrite(item.step) && isTool(item.step)) {
        if (!plan || item.step.toolCallId !== plan.first) continue;
        item = { key: plan.key, kind: "plan", plan: plan.plan };
      }
      item = reuse.item(item);
      if (!full || item.kind === "text" || always) {
        blocks.push({ key: item.key, kind: "shown", item });
        continue;
      }
      const previous = blocks.at(-1);
      if (previous?.kind === "log") previous.items.push(item);
      else blocks.push({ key: `log:${item.key}`, kind: "log", items: [item] });
      logged++;
      if (item.kind === "step") {
        if (!isTool(item.step)) facts.thoughts++;
        else {
          facts.steps++;
          if (item.step.state === "output-error") facts.failed++;
          if (denied(item.step)) facts.denied++;
        }
      }
    }
    if (!live && !raw.steer && !blocks.length) return [];
    return [reuse.section({ key: raw.key, first: index === 0, steer: raw.steer, blocks: blocks.map(reuse.block), facts, logged })];
  });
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
      : !facts.steps && facts.thoughts
        ? `Thought${took}`
        : `Worked${took}`;
  const detail = [...(facts.steps ? [stepsSaid(facts.steps)] : []), ...(facts.denied && !options.compact ? [`${facts.denied} denied`] : [])];
  const failed = facts.failed ? `${facts.failed} failed` : undefined;
  return { clause, detail, failed, sentence: [clause, ...detail, ...(failed ? [failed] : [])].join(" · ") };
}
