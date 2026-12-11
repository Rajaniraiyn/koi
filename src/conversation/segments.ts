// Maps AI SDK part types to timeline atoms, then segments:
//   text                     -> `text`
//   steering-message         -> `steer`
//   tool-*, dynamic-tool,    -> `step`s; in segments consecutive steps fold into one `work` group
//   reasoning
//   data-question            -> `question`: the agent's question, kept in place whether pending, answered or skipped
//   data-steer               -> `untaken` until a `steering-message` answers it
//   data-wake                -> not drawn here: the turn's divider (`wake.tsx`) draws it
//   subagent calls,          -> one `agents` atom per reply (at the first), which `agents-row.tsx` draws as a group;
//   data-subagent,              a delegating call (`delegate_task`) that went through is its run's card, so no row
//   delegate_task
//   data-file-change, file, source, step-start -> not drawn here
// Keys come from the part (call id, else position), so views stay stable while the reply grows. A turn's fold
// (`fold.ts`) reads the atoms; the subagent panel reads the segments.
import { type FileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart, type ReasoningUIPart } from "ai";
import type { QuestionState } from "../harness/question";
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import { parentOf } from "../host/messages";
import { agentIds, groupedIn } from "./agents";

export type Step = ToolPart | ReasoningUIPart;
export type Words = { key: string; kind: "text"; text: string; streaming: boolean; part: AgentPart };
export type Steer = { key: string; kind: "steer"; text: string; files: FileUIPart[]; part: AgentPart };
/** An agent's question, by its request id. */
export type Asking = { key: string; kind: "question"; id: string; state: QuestionState; part: AgentPart };
/** The agents a reply started, by their calls' ids (a run's record's id), keyed by the first. */
export type Agents = { key: string; kind: "agents"; ids: string[] };
/** `alone`: never grouped with its neighbours (see `standsAlone`). */
export type Atom = Words | Steer | Asking | Agents | { key: string; kind: "step"; step: Step; alone: boolean };
export type Segment = Words | Steer | Asking | Agents | { key: string; kind: "work"; steps: Step[] };

export const isTool = (step: Step): step is ToolPart => step.type !== "reasoning";

export const stepKey = (step: Step, index: number) => (isTool(step) ? step.toolCallId : `thought:${index}`);

/** Calls never folded into a group: ones the user must see (a subagent's call awaiting approval among them). */
const standsAlone = (part: ToolPart) =>
  part.state === "approval-requested" || part.state === "output-error" || part.type === "tool-TodoWrite" || part.type === "tool-update_plan";

/** The main agent's parts as atoms, or with `parent` that subagent call's. A subagent's call awaiting approval is also the main agent's. */
export function atoms(parts: readonly AgentPart[], parent?: string): Atom[] {
  // Claude's `AskUserQuestion` call is the question's card (`data-question`) once the reply has one.
  const asked = parts.some((part) => part.type === "data-question");
  const ids = agentIds(parts, parent);
  const grouped = new Set(ids);
  let placed = false;
  // The group sits where its first agent appears: its call, or its record when the call comes later or never.
  const group = (): Atom[] => {
    if (placed) return [];
    placed = true;
    return [{ key: `agents:${ids[0]}`, kind: "agents", ids }];
  };
  return parts.flatMap((part, index): Atom[] => {
    if (part.type === "data-subagent") return part.id && grouped.has(part.id) ? group() : [];
    if (groupedIn(part, grouped)) return group();
    if (parentOf(part) !== parent) return !parent && isToolUIPart(part) && part.state === "approval-requested" ? [{ key: part.toolCallId, kind: "step", step: part, alone: true }] : [];
    if (isTextUIPart(part)) return part.text.trim() ? [{ key: `text:${index}`, kind: "text", text: part.text, streaming: part.state === "streaming", part }] : [];
    if (part.type === "steering-message") {
      const text = part.parts.flatMap((each) => (each.type === "text" ? [each.text] : [])).join("\n");
      return [{ key: `steer:${part.id}`, kind: "steer", text, files: part.parts.filter((each) => each.type === "file"), part }];
    }
    if (part.type === "data-question" && part.id) return [{ key: `question:${part.id}`, kind: "question", id: part.id, state: part.data, part }];
    if (asked && part.type === "tool-AskUserQuestion") return [];
    if (isToolUIPart(part)) return [{ key: part.toolCallId, kind: "step", step: part, alone: standsAlone(part) }];
    if (isReasoningUIPart(part) && part.text.trim()) return [{ key: `thought:${index}`, kind: "step", step: part, alone: false }];
    return [];
  });
}

function built(parts: readonly AgentPart[], parent?: string): Segment[] {
  const out: Segment[] = [];
  let group: Step[] | undefined;
  for (const atom of atoms(parts, parent)) {
    if (atom.kind !== "step") {
      group = undefined;
      out.push(atom);
    } else if (atom.alone) {
      group = undefined;
      out.push({ key: `work:${atom.key}`, kind: "work", steps: [atom.step] });
    } else {
      if (!group) out.push({ key: `work:${atom.key}`, kind: "work", steps: (group = []) });
      group.push(atom.step);
    }
  }
  return out;
}

// The chat shares unchanged parts (`keep` in chat-state.ts), so identity is the whole test.
function same(before: Segment, next: Segment) {
  if (before.kind === "work") return next.kind === "work" && sameList(before.steps, next.steps);
  if (before.kind === "agents") return next.kind === "agents" && sameList(before.ids, next.ids);
  return next.kind !== "work" && next.kind !== "agents" && before.kind === next.kind && before.part === next.part;
}

const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((each, index) => each === b[index]);

/** Segments of the main agent's parts, or with `parent` the steps of that subagent call; unchanged ones from `before` are reused. */
export function segments(parts: readonly AgentPart[], parent?: string, before: readonly Segment[] = []): Segment[] {
  const prior = new Map(before.map((segment) => [segment.key, segment]));
  return built(parts, parent).map((segment) => {
    const was = prior.get(segment.key);
    return was && same(was, segment) ? was : segment;
  });
}

export const sameSegments = (a: readonly Segment[], b: readonly Segment[]) => a.length === b.length && a.every((segment, index) => segment === b[index]);

/** `data-steer` parts no `steering-message` answers yet. */
export function untaken(message: AgentMessage) {
  const taken = new Set(message.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
  return message.parts.flatMap((part) => (part.type === "data-steer" && !part.data.sent && !taken.has(part.id ?? "") ? [{ key: part.id ?? "", text: part.data.text, files: part.data.files ?? [] }] : []));
}
