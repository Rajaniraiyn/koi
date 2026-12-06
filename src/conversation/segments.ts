// A reply's parts as the timeline shows them: words, work and steers, in order.
// This is the one mapping from an AI SDK part type to what draws it:
//   text                    -> a `text` segment (Markdown, streaming while it writes)
//   steering-message        -> a `steer` segment (the user's words, sent mid-turn, in a bubble)
//   tool-*, dynamic-tool    -> a step of a `work` segment (`tool-views.tsx` has each tool's look);
//   reasoning                  consecutive steps fold into one group, collapsed under a summary
//   data-steer              -> `untaken` below, a bubble until a `steering-message` answers it
//   data-subagent           -> the subagent's run: its call's row, the bar over the composer, its panel
//   data-file-change        -> nothing of its own: the tool call that made the change shows it
//   file, source, step-start -> not part of the timeline (images show in the prompt's bubble)
// Every segment has a key from its first part (a call's id, else the part's position, which only ever grows by
// appending), so a view of it is the same view for as long as the reply goes on.
import { isReasoningUIPart, isTextUIPart, isToolUIPart, type ReasoningUIPart } from "ai";
import type { AgentMessage, AgentPart, ToolPart } from "../host/messages";
import { parentOf, startsSubagent } from "../host/messages";

export type Step = ToolPart | ReasoningUIPart;
export type Segment =
  | { key: string; kind: "text"; text: string; streaming: boolean; part: AgentPart }
  | { key: string; kind: "work"; steps: Step[] }
  | { key: string; kind: "steer"; text: string; part: AgentPart };

export const isTool = (step: Step): step is ToolPart => step.type !== "reasoning";

/** A step's key within its group: a call's id; a thought's place. */
export const stepKey = (step: Step, index: number) => (isTool(step) ? step.toolCallId : `thought:${index}`);

/** Calls the user must see, and subagents' (a run of their own): never folded away. */
const standsAlone = (part: ToolPart) =>
  startsSubagent(part) ||
  part.state === "approval-requested" || part.state === "output-error" || part.type === "tool-TodoWrite" || part.type === "tool-update_plan" || part.type === "tool-AskUserQuestion";

const workKey = (step: Step, index: number) => `work:${stepKey(step, index)}`;

function built(parts: readonly AgentPart[], parent?: string): Segment[] {
  const out: Segment[] = [];
  let group: Step[] | undefined;
  parts.forEach((part, index) => {
    if (parentOf(part) !== parent) {
      // A subagent's call waiting for approval stands among the main agent's steps too.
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

/**
 * Whether `next` shows what `before` did. The chat shares every part a chunk did not change (`keep` in
 * chat-state.ts), so identity is the whole test: a segment whose parts are the same is the same segment.
 */
function same(before: Segment, next: Segment) {
  if (before.kind === "work") return next.kind === "work" && before.steps.length === next.steps.length && before.steps.every((step, index) => step === next.steps[index]);
  return next.kind !== "work" && before.kind === next.kind && before.part === next.part;
}

/**
 * A message's parts as segments: the main agent's, or with `parent` the steps of the subagent that call started. With
 * `before` (the segments it made last), one that did not change is given back as it was, so its views see no change
 * while another part streams.
 */
export function segments(parts: readonly AgentPart[], parent?: string, before: readonly Segment[] = []): Segment[] {
  const prior = new Map(before.map((segment) => [segment.key, segment]));
  return built(parts, parent).map((segment) => {
    const was = prior.get(segment.key);
    return was && same(was, segment) ? was : segment;
  });
}

/** Whether two lists of segments are the same segments. */
export const sameSegments = (a: readonly Segment[], b: readonly Segment[]) => a.length === b.length && a.every((segment, index) => segment === b[index]);

/** The steers sent in a reply that the agent has not taken in (`data-steer` parts no `steering-message` answers). */
export function untaken(message: AgentMessage) {
  const taken = new Set(message.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
  return message.parts.flatMap((part) => (part.type === "data-steer" && !taken.has(part.id ?? "") ? [{ key: part.id ?? "", text: part.data.text }] : []));
}
