// Maps AI SDK part types to timeline segments:
//   text                     -> `text`
//   steering-message         -> `steer`
//   tool-*, dynamic-tool,    -> steps of a `work` segment; consecutive steps fold into one group
//   reasoning
//   data-steer               -> `untaken` until a `steering-message` answers it
//   data-subagent, data-file-change, file, source, step-start -> not drawn here
// Segment keys come from the first part (call id, else position), so views stay stable while the reply grows.
import { isReasoningUIPart, isTextUIPart, isToolUIPart, type ReasoningUIPart } from "ai";
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import { parentOf, startsSubagent } from "../host/messages";

export type Step = ToolPart | ReasoningUIPart;
export type Segment =
  | { key: string; kind: "text"; text: string; streaming: boolean; part: AgentPart }
  | { key: string; kind: "work"; steps: Step[] }
  | { key: string; kind: "steer"; text: string; part: AgentPart };

export const isTool = (step: Step): step is ToolPart => step.type !== "reasoning";

export const stepKey = (step: Step, index: number) => (isTool(step) ? step.toolCallId : `thought:${index}`);

/** Calls never folded into a group: subagents and ones the user must see. */
const standsAlone = (part: ToolPart) =>
  startsSubagent(part) ||
  part.state === "approval-requested" || part.state === "output-error" || part.type === "tool-TodoWrite" || part.type === "tool-update_plan" || part.type === "tool-AskUserQuestion";

const workKey = (step: Step, index: number) => `work:${stepKey(step, index)}`;

function built(parts: readonly AgentPart[], parent?: string): Segment[] {
  const out: Segment[] = [];
  let group: Step[] | undefined;
  parts.forEach((part, index) => {
    if (parentOf(part) !== parent) {
      // A subagent's call awaiting approval also shows among the main agent's steps.
      if (parent || !isToolUIPart(part) || part.state !== "approval-requested") return;
      group = undefined;
      out.push({ key: workKey(part, index), kind: "work", steps: [part] });
    } else if (isTextUIPart(part)) {
      group = undefined;
      if (part.text.trim()) out.push({ key: `text:${index}`, kind: "text", text: part.text, streaming: part.state === "streaming", part });
    } else if (part.type === "steering-message") {
      group = undefined;
      out.push({ key: `steer:${part.id}`, kind: "steer", text: part.parts.flatMap((each) => (each.type === "text" ? [each.text] : [])).join("\n"), part });
    } else if (isToolUIPart(part) && standsAlone(part)) {
      group = undefined;
      out.push({ key: workKey(part, index), kind: "work", steps: [part] });
    } else if (isToolUIPart(part) || (isReasoningUIPart(part) && part.text.trim())) {
      if (!group) out.push({ key: workKey(part, index), kind: "work", steps: (group = []) });
      group.push(part);
    }
  });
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
