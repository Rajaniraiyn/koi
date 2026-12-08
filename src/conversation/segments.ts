// Maps AI SDK part types to timeline atoms, then segments:
//   text                     -> `text`
//   steering-message         -> `steer`
//   tool-*, dynamic-tool,    -> `step`s; in segments consecutive steps fold into one `work` group
//   reasoning
//   data-steer               -> `untaken` until a `steering-message` answers it
//   data-wake                -> not drawn here: the turn's divider (`wake.tsx`) draws it
//   data-subagent, data-file-change, file, source, step-start -> not drawn here
// Keys come from the part (call id, else position), so views stay stable while the reply grows. A turn's fold
// (`fold.ts`) reads the atoms; the subagent panel reads the segments.
import { isReasoningUIPart, isTextUIPart, isToolUIPart, type ReasoningUIPart } from "ai";
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import { parentOf, startsSubagent } from "../host/messages";

export type Step = ToolPart | ReasoningUIPart;
export type Words = { key: string; kind: "text"; text: string; streaming: boolean; part: AgentPart };
export type Steer = { key: string; kind: "steer"; text: string; part: AgentPart };
/** `alone`: never grouped with its neighbours (see `standsAlone`). */
type Atom = Words | Steer | { key: string; kind: "step"; step: Step; alone: boolean };
export type Segment = Words | Steer | { key: string; kind: "work"; steps: Step[] };

export const isTool = (step: Step): step is ToolPart => step.type !== "reasoning";

export const stepKey = (step: Step, index: number) => (isTool(step) ? step.toolCallId : `thought:${index}`);

/** Calls never folded into a group: subagents and ones the user must see. */
const standsAlone = (part: ToolPart) =>
  startsSubagent(part) ||
  part.state === "approval-requested" || part.state === "output-error" || part.type === "tool-TodoWrite" || part.type === "tool-update_plan" || part.type === "tool-AskUserQuestion";

/** The main agent's parts as atoms, or with `parent` that subagent call's. A subagent's call awaiting approval is also the main agent's. */
export function atoms(parts: readonly AgentPart[], parent?: string): Atom[] {
  return parts.flatMap((part, index): Atom[] => {
    if (parentOf(part) !== parent) return !parent && isToolUIPart(part) && part.state === "approval-requested" ? [{ key: part.toolCallId, kind: "step", step: part, alone: true }] : [];
    if (isTextUIPart(part)) return part.text.trim() ? [{ key: `text:${index}`, kind: "text", text: part.text, streaming: part.state === "streaming", part }] : [];
    if (part.type === "steering-message") return [{ key: `steer:${part.id}`, kind: "steer", text: part.parts.flatMap((each) => (each.type === "text" ? [each.text] : [])).join("\n"), part }];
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
  if (before.kind === "work") return next.kind === "work" && before.steps.length === next.steps.length && before.steps.every((step, index) => step === next.steps[index]);
  return next.kind !== "work" && before.kind === next.kind && before.part === next.part;
}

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
  return message.parts.flatMap((part) => (part.type === "data-steer" && !taken.has(part.id ?? "") ? [{ key: part.id ?? "", text: part.data.text }] : []));
}
