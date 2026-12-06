// An agent's work between its words, as T3 Code shows it: consecutive tool
// calls (and the reasoning among them) fold into one group, collapsed under a
// summary ("Ran 3 commands and changed 2 files"); while it runs, the group
// says "Working…". A call that needs the user (an approval, a question, the
// plan) or failed stands alone and open (`segments.ts` decides). One call is its
// own row. A subagent's steps are not the main agent's: they show in its panel,
// its call a line of its own, save one waiting for approval, which stands here too.
import type { ReasoningUIPart } from "ai";
import { signal, Text, View } from "nsh";
import { Button as Pressable, Collapsible, TextView } from "nsh/base";
import { Brain, ChevronDown, ChevronRight } from "nsh-icon-lucide";
import { display } from "../settings/preferences";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";
import type { Approve } from "./approval";
import { changesOf } from "./file-changes";
import { Row } from "./row";
import { isTool, type Step, stepKey } from "./segments";
import { Tool } from "./tool";

export { type Segment, segments } from "./segments";
/** @deprecated phase 2: import from ./usage */
export { compact, TurnUsage, usageOf } from "./usage";

const running = (step: Step) => isTool(step) && (step.state === "input-streaming" || step.state === "input-available" || step.state === "approval-responded");

/** What a group's calls did, as T3 Code buckets them, most telling first. */
const actions = [
  { types: ["tool-bash"], say: (n: number) => `ran ${n} command${n === 1 ? "" : "s"}` },
  { types: ["tool-write", "tool-edit", "tool-fileChange"], files: true, say: (n: number) => `changed ${n} file${n === 1 ? "" : "s"}` },
  { types: ["tool-read"], say: (n: number) => `read ${n} file${n === 1 ? "" : "s"}` },
  { types: ["tool-grep", "tool-glob"], say: (n: number) => `searched the code ${n === 1 ? "once" : `${n} times`}` },
  { types: ["tool-webSearch", "tool-WebFetch"], say: (n: number) => `searched the web ${n === 1 ? "once" : `${n} times`}` },
];

/** A group's summary: its two weightiest actions, then the rest as other tools. Edits count files, not calls. */
export function summary(steps: Step[]) {
  const tools = steps.filter(isTool);
  if (!tools.length) return "Thought";
  const done = actions.flatMap(({ types, files, say }) => {
    const calls = tools.filter((tool) => types.includes(tool.type));
    const n = files ? new Set(calls.flatMap((call) => changesOf(call).map((change) => change.path))).size : calls.length;
    return n ? [{ calls: calls.length, text: say(n) }] : [];
  });
  const named = done.slice(0, 2);
  const others = tools.length - named.reduce((sum, action) => sum + action.calls, 0);
  const clauses = [...named.map((action) => action.text), ...(others ? [`used ${others} other tool${others === 1 ? "" : "s"}`] : [])];
  const text = clauses.length > 1 ? `${clauses.slice(0, -1).join(", ")} and ${clauses.at(-1)}` : clauses[0];
  return text[0].toUpperCase() + text.slice(1);
}

/** A thought's Markdown (Codex's summaries open with a bold title), muted. */
const thought = { root: "text-sm text-muted-foreground", code: "rounded-sm bg-muted px-1 font-mono text-xs", codeBlockCode: "font-mono text-(length:--text-code)" };

/** Reasoning as a muted line that opens to the thought: "Thinking" while it streams. */
function Thought(props: { step: ReasoningUIPart }) {
  const open = signal(false);
  return (
    <Row
      icon={Brain}
      title={props.step.state === "streaming" ? "Thinking" : "Thought"}
      detail={<TextView markdown={props.step.text} options={{ streaming: props.step.state === "streaming" }} classes={thought} />}
      open={open()}
      onToggle={() => open.set(!open())}
    />
  );
}

function StepRow(props: { step: Step; onApprove: Approve }) {
  const tool = () => (isTool(props.step) ? props.step : undefined);
  const thinking = () => (isTool(props.step) ? undefined : props.step);
  return (
    <If when={tool()} else={<If when={thinking()}>{(step) => <Thought step={step()} />}</If>}>
      {(part) => <Tool part={part()} onApprove={props.onApprove} />}
    </If>
  );
}

/** A group's rows, kept by call: a streamed chunk updates the row of its own call and no other. */
function Steps(props: { steps: Step[]; onApprove: Approve }) {
  return (
    <Each of={props.steps} key={stepKey}>
      {(step) => <StepRow step={step()} onApprove={props.onApprove} />}
    </Each>
  );
}

/** A group of work: one call as itself; several under a summary that opens them. Its rows are kept by call. */
export function Work(props: { steps: Step[]; onApprove: Approve }) {
  const open = signal(display().expandTools);
  /** Reasoning among them unless Appearance hides it. */
  const steps = () => (display().showReasoning ? props.steps : props.steps.filter(isTool));
  const live = () => steps().findLast(running);
  const label = () => (live() ? "Working…" : summary(steps()));
  return (
    <If when={steps().length > 1} else={<Steps steps={steps()} onApprove={props.onApprove} />}>
      <Collapsible
        reveal
        open={open()}
        content={<View class="ml-1.5 border-l border-border pl-3"><Steps steps={steps()} onApprove={props.onApprove} /></View>}
      >
        <Pressable onPress={() => open.set(!open())} accessibilityLabel={label()} class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-1.5 self-start rounded-(--radius-control) px-1.5 hover:bg-hover active:bg-selected ${focusRing}`}>
          <Glyph icon={open() ? ChevronDown : ChevronRight} size={iconSize.small} class="text-muted-foreground" />
          <Text class="text-sm text-muted-foreground group-hover:text-foreground">{label()}</Text>
        </Pressable>
      </Collapsible>
    </If>
  );
}
