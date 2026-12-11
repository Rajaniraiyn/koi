// A turn's activity stays in time order. Consecutive steps can be hidden together, while narration, approvals and
// each reply's agents (one group, `agents-row.tsx`) stay visible. Steers start new sections. Unchanged rows keep their identity while streaming.
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import type { Activity } from "../theme/preferences";
import { changesOf, countsOf } from "./file-changes";
import { type Agents, type Asking, type Atom, atoms, isTool, type Step, type Steer, type Words } from "./segments";
import { type Plan, planIn } from "./todos";

type StepItem = { key: string; kind: "step"; step: Step };
export type Item = Words | Asking | Agents | StepItem | { key: string; kind: "plan"; plan: Plan };
export type Block = { key: string; kind: "log"; items: StepItem[] } | { key: string; kind: "shown"; item: Item };
export type Section = { key: string; steer?: Steer; blocks: Block[] };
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

/** Keep approvals and errors outside a tool group. */
const pinned = (step: Step) => isTool(step) && (step.state === "approval-requested" || step.state === "output-error");

type Entry = { item: Item; message: AgentMessage };

/** What a fold read of replies, for the budget tests: the replies it took apart (a published reply never changes, so once each). */
export const foldWork = { messages: 0 };

/** A reply's atoms with the keys they hold in the session. Calls are keyed by their id; words and thoughts by their place, which repeats from one reply to the next. */
const atomsIn = new WeakMap<AgentMessage, { atom: Atom; key: string }[]>();
function keyedAtoms(message: AgentMessage) {
  let found = atomsIn.get(message);
  if (!found) {
    foldWork.messages++;
    found = atoms(message.parts).map((atom) => ({ atom, key: atom.kind === "step" && isTool(atom.step) ? atom.key : `${message.id}:${atom.key}` }));
    atomsIn.set(message, found);
  }
  return found;
}

/** Splits the turn's atoms into sections at each steer, keyed in the session. */
function sectionsOf(turnKey: string, replies: readonly AgentMessage[], showReasoning: boolean) {
  const sections: { key: string; steer?: Steer; entries: Entry[] }[] = [{ key: turnKey, entries: [] }];
  for (const message of replies) {
    for (const { atom, key } of keyedAtoms(message)) {
      if (atom.kind === "steer") sections.push({ key: `${turnKey}:${atom.key}`, steer: { ...atom, key }, entries: [] });
      else if (atom.kind === "text" || atom.kind === "question") sections.at(-1)?.entries.push({ item: { ...atom, key }, message });
      // Keyed by its first agent's call, unique in the session, as calls are.
      else if (atom.kind === "agents") sections.at(-1)?.entries.push({ item: atom, message });
      else if (showReasoning || isTool(atom.step)) sections.at(-1)?.entries.push({ item: { key, kind: "step", step: atom.step }, message });
    }
  }
  return sections;
}

const planWrites = new WeakMap<AgentMessage, { id: string; plan?: Plan }[]>();
/** The plan writes of a reply, read once. */
function writesIn(message: AgentMessage) {
  let found = planWrites.get(message);
  if (!found) {
    found = message.parts.flatMap((part) => ("toolCallId" in part && (part.type === "tool-TodoWrite" || part.type === "tool-update_plan") ? [{ id: part.toolCallId, plan: planIn(part) }] : []));
    planWrites.set(message, found);
  }
  return found;
}

/** The latest plan the turn wrote, and the key of its first plan write, where the plan sits in the log. */
function planOf(replies: readonly AgentMessage[]) {
  let first: string | undefined;
  let plan: Plan | undefined;
  for (const message of replies)
    for (const write of writesIn(message)) {
      first ??= write.id;
      plan = write.plan ?? plan;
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

const filesOfMessage = new WeakMap<AgentMessage, { paths: string[]; added: number; removed: number }>();
/** What a reply's finished edits changed, read once. */
function editsIn(message: AgentMessage) {
  let found = filesOfMessage.get(message);
  if (!found) {
    found = { paths: [], added: 0, removed: 0 };
    for (const part of message.parts) {
      const edit = editOf(part);
      found.paths.push(...edit.paths);
      found.added += edit.added;
      found.removed += edit.removed;
    }
    filesOfMessage.set(message, found);
  }
  return found;
}

/** The files the turn's finished edits changed (a subagent's too), and their lines added and removed. */
function filesOf(replies: readonly AgentMessage[]): Files {
  const paths = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const message of replies) {
    const edit = editsIn(message);
    edit.paths.forEach((path) => paths.add(path));
    added += edit.added;
    removed += edit.removed;
  }
  return { count: paths.size, added, removed };
}

function sameItem(a: Item, b: Item) {
  if (a.kind === "text" || a.kind === "question") return b.kind === a.kind && a.part === b.part;
  if (a.kind === "agents") return b.kind === "agents" && sameList(a.ids, b.ids);
  return a.kind === "step" ? b.kind === "step" && a.step === b.step : b.kind === "plan" && a.plan === b.plan;
}
const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((each, index) => each === b[index]);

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
      const same = was && was.steer?.part === next.steer?.part && sameList(was.blocks, next.blocks);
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
    // A steer ends the previous section. Keep its last passage as well as the turn's final one.
    const lastText = activity === "zen" && !live ? raw.entries.findLastIndex(({ item }) => item.kind === "text") : -1;
    const finalReply = raw.entries[lastText]?.message;
    const beforeLastText = finalReply ? raw.entries.findLastIndex(({ item, message }, at) => at < lastText && (item.kind !== "text" || message !== finalReply)) : -1;
    for (const [at, entry] of raw.entries.entries()) {
      let item = entry.item;
      if (activity === "zen" && item.kind === "text" && (at <= beforeLastText || at > lastText)) continue;
      const always = item.kind === "step" && pinned(item.step);
      if (!full && item.kind === "step" && !always && !(isTool(item.step) && (problem(item.step) || (activity === "failures" && live && running(item.step))))) continue;
      if (item.kind === "step" && isPlanWrite(item.step) && isTool(item.step)) {
        if (!plan || item.step.toolCallId !== plan.first) continue;
        item = { key: plan.key, kind: "plan", plan: plan.plan };
      }
      item = reuse.item(item);
      if (!full || item.kind !== "step" || always) {
        blocks.push({ key: item.key, kind: "shown", item });
        continue;
      }
      const previous = blocks.at(-1);
      if (previous?.kind === "log") previous.items.push(item);
      else blocks.push({ key: `log:${item.key}`, kind: "log", items: [item] });
    }
    if (!live && !raw.steer && !blocks.length) return [];
    return [reuse.section({ key: raw.key, steer: raw.steer, blocks: blocks.map(reuse.block) })];
  });
  const files = filesOf(replies);
  const same = before && sameList(before.sections, sections) && before.files.count === files.count && before.files.added === files.added && before.files.removed === files.removed;
  return before && same ? before : { sections, files };
}
