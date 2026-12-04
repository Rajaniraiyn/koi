// An agent's work between its words, as T3 Code shows it: consecutive tool
// calls (and the reasoning among them) fold into one group, collapsed under a
// summary ("Ran 3 commands and changed 2 files"); while it runs, the group
// names its latest call. A call that needs the user (an approval, a question,
// the plan) or failed stands alone and open. One call is its own row.
import { isReasoningUIPart, isTextUIPart, isToolUIPart, type ReasoningUIPart } from "ai";
import { signal, Text, View } from "nsh";
import { Button as Pressable, Collapsible } from "nsh/base";
import { Icon } from "nsh-icon";
import { Brain, ChevronDown, ChevronRight } from "nsh-icon-lucide";
import type { AgentPart } from "../host/messages";
import { Spinner } from "../ui/spinner";
import { type Approve, changesOf, Row, Tool, type ToolPart } from "./tool";

type Step = ToolPart | ReasoningUIPart;
export type Segment = { kind: "text"; text: string; streaming: boolean } | { kind: "work"; steps: Step[] } | { kind: "steer"; text: string };

const isTool = (step: Step): step is ToolPart => step.type !== "reasoning";

/** Calls the user must see: never folded away. */
const standsAlone = (part: ToolPart) =>
  part.state === "approval-requested" || part.state === "output-error" || part.type === "tool-TodoWrite" || part.type === "tool-AskUserQuestion";

/** A message's parts as text and groups of work. */
export function segments(parts: AgentPart[]): Segment[] {
  const out: Segment[] = [];
  let group: Step[] | undefined;
  for (const part of parts) {
    if (isTextUIPart(part)) {
      group = undefined;
      if (part.text.trim()) out.push({ kind: "text", text: part.text, streaming: part.state === "streaming" });
    } else if (part.type === "steering-message") {
      group = undefined;
      out.push({ kind: "steer", text: part.parts.flatMap((each) => (each.type === "text" ? [each.text] : [])).join("\n") });
    } else if (isToolUIPart(part) && standsAlone(part)) {
      group = undefined;
      out.push({ kind: "work", steps: [part] });
    } else if (isToolUIPart(part) || (isReasoningUIPart(part) && part.text.trim())) {
      if (!group) out.push({ kind: "work", steps: (group = []) });
      group.push(part);
    }
  }
  return out;
}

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

/** Reasoning as a muted line that opens to the thought: "Thinking" while it streams. */
function Thought(props: { step: ReasoningUIPart }) {
  const open = signal(false);
  return (
    <Row
      icon={Brain}
      title={props.step.state === "streaming" ? "Thinking" : "Thought"}
      detail={<Text class="text-sm text-muted-foreground">{props.step.text}</Text>}
      open={open()}
      onToggle={() => open.set(!open())}
    />
  );
}

function StepRow(props: { step: Step; onApprove: Approve }) {
  return (
    <If when={isTool(props.step) ? props.step : null} else={<Thought step={props.step as ReasoningUIPart} />}>
      {(part) => <Tool part={part()} onApprove={props.onApprove} />}
    </If>
  );
}

/** A group of work: one call as itself; several under a summary that opens them. */
export function Work(props: { steps: Step[]; onApprove: Approve }) {
  const open = signal(false);
  const live = () => props.steps.findLast(running);
  const label = () => (live() ? "Working…" : summary(props.steps));
  return (
    <If when={props.steps.length > 1} else={<Each of={props.steps} key="index">{(step) => <StepRow step={step()} onApprove={props.onApprove} />}</Each>}>
      <Collapsible
        reveal
        open={open()}
        content={
          <View class="ml-1.5 border-l border-border pl-3">
            <Each of={props.steps} key="index">{(step) => <StepRow step={step()} onApprove={props.onApprove} />}</Each>
          </View>
        }
      >
        <Pressable onPress={() => open.set(!open())} accessibilityLabel={label()} class="h-7 flex-row items-center gap-1.5 self-start rounded-md active:opacity-60">
          <Icon icon={open() ? ChevronDown : ChevronRight} size={14} class="text-muted-foreground" />
          <Text class="text-sm text-muted-foreground">{label()}</Text>
        </Pressable>
      </Collapsible>
    </If>
  );
}

/** Seconds as T3 Code says them: "8s", "1m 05s". */
export const elapsed = (seconds: number) => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`);

/** The timeline's last line while the agent works: a turning ring and how long it has been at it. */
export function Working(props: { seconds: number; waiting?: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" class="h-7 flex-row items-center gap-2">
      <If when={!props.waiting} else={<View class="size-3.5 items-center justify-center"><View class="size-2 rounded-full bg-warn" /></View>}>
        <Spinner />
      </If>
      <Text class="text-sm text-muted-foreground tabular-nums">{props.waiting ? "Waiting for your approval" : `Working for ${elapsed(props.seconds)}`}</Text>
    </View>
  );
}
