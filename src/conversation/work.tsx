// An agent's work between its words, as T3 Code shows it: consecutive tool
// calls (and the reasoning among them) fold into one group, collapsed under a
// summary ("Ran 3 commands and changed 2 files"); while it runs, the group
// names its latest call. A call that needs the user (an approval, a question,
// the plan) or failed stands alone and open. One call is its own row.
// A subagent's steps are not the main agent's: they show in its panel, its
// call a line of its own, save one waiting for approval, which stands here too.
import { isReasoningUIPart, isTextUIPart, isToolUIPart, type ReasoningUIPart } from "ai";
import { signal, Text, View } from "nsh";
import { display } from "../settings/preferences";
import { Button as Pressable, Collapsible, TextView, Tooltip } from "nsh/base";
import { Brain, ChevronDown, ChevronRight } from "nsh-icon-lucide";
import { type AgentMetadata, type AgentPart, parentOf, startsSubagent } from "../host/messages";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { type Approve, changesOf, elapsed, Row, Tool, type ToolPart } from "./tool";

export { elapsed };

type Step = ToolPart | ReasoningUIPart;
export type Segment = { kind: "text"; text: string; streaming: boolean; part?: object } | { kind: "work"; steps: Step[] } | { kind: "steer"; text: string; part?: object };

const isTool = (step: Step): step is ToolPart => step.type !== "reasoning";

/** Calls the user must see, and subagents' (a run of their own): never folded away. */
const standsAlone = (part: ToolPart) =>
  startsSubagent(part) ||
  part.state === "approval-requested" || part.state === "output-error" || part.type === "tool-TodoWrite" || part.type === "tool-update_plan" || part.type === "tool-AskUserQuestion";

/**
 * A message's parts as text and groups of work: the main agent's, or with `parent` the steps of the subagent that call
 * started. In the main agent's, a subagent's call waiting for approval stands among them too.
 */
export function segments(parts: AgentPart[], parent?: string): Segment[] {
  return built(parts, parent).map(kept);
}

/**
 * The segments made before, by their first part: a part the chat did not change is the same object (`keep` in
 * chat-state.ts), so a segment whose parts are all as before is given back as it was, and its views (a group's rows, a
 * text's Markdown) see no change while another part streams.
 */
const made = new WeakMap<object, Segment>();
const firstOf = (segment: Segment): object | undefined => (segment.kind === "work" ? segment.steps[0] : segment.part);
function kept(segment: Segment): Segment {
  const first = firstOf(segment);
  if (!first) return segment;
  const before = made.get(first);
  const same =
    before?.kind === segment.kind &&
    (segment.kind === "work"
      ? before.kind === "work" && before.steps.length === segment.steps.length && before.steps.every((step, index) => step === segment.steps[index])
      : before.kind !== "work" && before.text === segment.text && (segment.kind !== "text" || (before.kind === "text" && before.streaming === segment.streaming)));
  if (same) return before;
  made.set(first, segment);
  return segment;
}

function built(parts: AgentPart[], parent?: string): Segment[] {
  const out: Segment[] = [];
  let group: Step[] | undefined;
  for (const part of parts) {
    if (parentOf(part) !== parent) {
      if (parent || !isToolUIPart(part) || part.state !== "approval-requested") continue;
      group = undefined;
      out.push({ kind: "work", steps: [part] });
      continue;
    }
    if (isTextUIPart(part)) {
      group = undefined;
      if (part.text.trim()) out.push({ kind: "text", text: part.text, streaming: part.state === "streaming", part });
    } else if (part.type === "steering-message") {
      group = undefined;
      out.push({ kind: "steer", text: part.parts.flatMap((each) => (each.type === "text" ? [each.text] : [])).join("\n"), part });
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
  const tool = () => (isTool(props.step) ? props.step : null);
  const thought = () => (isTool(props.step) ? null : props.step);
  return (
    <If when={tool()} else={<If when={thought()}>{(step) => <Thought step={step()} />}</If>}>
      {(part) => <Tool part={part()} onApprove={props.onApprove} />}
    </If>
  );
}

/** A group of work: one call as itself; several under a summary that opens them. */
export function Work(props: { steps: Step[]; onApprove: Approve }) {
  const open = signal(display().expandTools);
  /** Reasoning among them unless Appearance hides it. */
  const steps = () => (display().showReasoning ? props.steps : props.steps.filter(isTool));
  const live = () => steps().findLast(running);
  const label = () => (live() ? "Working…" : summary(steps()));
  return (
    <If when={steps().length > 1} else={<Each of={steps()} key="index">{(step) => <StepRow step={step()} onApprove={props.onApprove} />}</Each>}>
      <Collapsible
        reveal
        open={open()}
        content={
          <View class="ml-1.5 border-l border-border pl-3">
            <Each of={steps()} key="index">{(step) => <StepRow step={step()} onApprove={props.onApprove} />}</Each>
          </View>
        }
      >
        <Pressable onPress={() => open.set(!open())} accessibilityLabel={label()} class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-1.5 self-start rounded-(--radius-control) px-1.5 hover:bg-hover active:bg-selected ${focusRing}`}>
          <Glyph icon={open() ? ChevronDown : ChevronRight} size={iconSize.small} class="text-muted-foreground" />
          <Text class="text-sm text-muted-foreground group-hover:text-foreground">{label()}</Text>
        </Pressable>
      </Collapsible>
    </If>
  );
}

/** A count as a status line says it: "940", "12.4k", "1.2M". */
export const compact = (n: number) => {
  const [scale, unit] = n >= 999_950 ? [1_000_000, "M"] : n >= 1000 ? [1000, "k"] : [1, ""];
  return `${Number((n / scale).toFixed(scale === 1 ? 0 : 1))}${unit}`;
};

/** Dollars as a status line says them: "$0.08", "$1.20", and under a cent "<$0.01". */
export const dollars = (usd: number) => (usd > 0 && usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`);

/**
 * A finished turn's usage as one line ("12.4k tokens · $0.08 · Opus 5.5 · 42s") and its breakdown, line by line;
 * what the agent did not report is left out, and none when it reported no tokens nor cost. `modelName`: a model's label.
 */
export function usageOf(metadata: AgentMetadata | undefined, modelName: (id: string) => string = (id) => id) {
  if (!metadata) return undefined;
  const { usage, costUsd, model, durationMs } = metadata;
  const reported = usage?.inputTokens !== undefined || usage?.outputTokens !== undefined;
  const tokens = usage?.totalTokens ?? (reported ? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0) : undefined);
  if (tokens === undefined && costUsd === undefined) return undefined;
  const seconds = durationMs === undefined ? undefined : Math.round(durationMs / 1000);
  const line = [
    tokens === undefined ? "" : `${compact(tokens)} tokens`,
    costUsd === undefined ? "" : dollars(costUsd),
    model ? modelName(model) : "",
    seconds === undefined ? "" : elapsed(seconds),
  ].filter(Boolean);
  const count = (label: string, n: number | undefined) => (n ? [`${label}: ${n.toLocaleString("en-US")}`] : []);
  const breakdown = [
    ...count("Input tokens", usage?.inputTokens),
    ...count("Read from cache", usage?.inputTokenDetails?.cacheReadTokens),
    ...count("Written to cache", usage?.inputTokenDetails?.cacheWriteTokens),
    ...count("Output tokens", usage?.outputTokens),
    ...count("Reasoning", usage?.outputTokenDetails?.reasoningTokens),
    ...(costUsd === undefined ? [] : [`Cost: $${costUsd.toFixed(4)}`]),
    ...(model ? [`Model: ${model}`] : []),
    ...(seconds === undefined ? [] : [`Took ${elapsed(seconds)}`]),
  ];
  return { line: line.join(" · "), breakdown };
}

/** Under a finished turn: what it used, in one quiet line, its breakdown in a tooltip. */
export function TurnUsage(props: { metadata: AgentMetadata | undefined; modelName?: (id: string) => string }) {
  return (
    <If when={usageOf(props.metadata, props.modelName)}>
      {(usage) => (
        <View
          accessibilityLabel={`Usage: ${usage().line}`}
          tooltip={
            <Tooltip class="gap-0.5 rounded-(--radius-control) border border-border bg-popover px-2 py-1 shadow-sm">
              <Each of={usage().breakdown} key="index">{(line) => <Text class="text-xs text-popover-foreground tabular-nums">{line()}</Text>}</Each>
            </Tooltip>
          }
          class="self-start"
        >
          <Text class="text-xs text-faint tabular-nums">{usage().line}</Text>
        </View>
      )}
    </If>
  );
}

/** The timeline's last line while the agent works: a turning ring and how long it has been at it. */
export function Working(props: { seconds: number }) {
  return (
    <View accessibilityLiveRegion="polite" class={`${smallHeight} flex-row items-center gap-2`}>
      <Spinner />
      <Text class="text-sm text-muted-foreground tabular-nums">{`Working for ${elapsed(props.seconds)}`}</Text>
    </View>
  );
}
