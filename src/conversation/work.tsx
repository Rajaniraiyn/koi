// A step's row (a call or a thought), and a group of consecutive steps folded under a summary ("Ran 3 commands and
// changed 2 files"), as the subagent panel shows a run. Open states live in the disclosure store, so they survive the
// list reusing a cell for another turn.
import type { ReasoningUIPart } from "ai";
import { Text, View } from "nsh";
import { Button as Pressable, Collapsible, TextView } from "nsh/base";
import { display } from "../theme/preferences";
import { Glyph } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";
import { Shimmer } from "../ui/shimmer";
import type { Approve } from "./approval";
import { changesOf } from "./file-changes";
import { disclosure, reveals, stepsOpen } from "./disclosure";
import { running } from "./fold";
import { recent } from "./recent";
import { replyImage } from "./reply-image";
import { Row } from "./row";
import { ToolScope } from "./scope";
import { isTool, type Step, stepKey } from "./segments";
import { elapsed, ticking } from "./runs";
import { ToolRow } from "./tool-row";
import { focusRing, hover, press } from "../ui/states";
import { Button } from "../ui/button";
import * as icon from "../ui/icon";


// Buckets of what a group did, most telling first.
const actions = [
  { types: ["tool-bash"], say: (n: number) => `ran ${n} command${n === 1 ? "" : "s"}` },
  { types: ["tool-write", "tool-edit", "tool-fileChange"], files: true, say: (n: number) => `changed ${n} file${n === 1 ? "" : "s"}` },
  { types: ["tool-read"], say: (n: number) => `read ${n} file${n === 1 ? "" : "s"}` },
  { types: ["tool-grep", "tool-glob"], say: (n: number) => `searched the code ${n === 1 ? "once" : `${n} times`}` },
  { types: ["tool-webSearch", "tool-WebFetch"], say: (n: number) => `searched the web ${n === 1 ? "once" : `${n} times`}` },
];

/** The clauses are English, so they are joined as English joins them ("a, b, and c"). */
const englishList = new Intl.ListFormat("en", { type: "conjunction" });

/** The two weightiest actions, then the rest as other tools. Edits count files, not calls. */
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
  const text = englishList.format(clauses);
  return text[0].toUpperCase() + text.slice(1);
}

/** Classes of a thought's words, and of the interim words in a turn's log: quieter than the reply. */
export const thought = { root: "text-sm text-muted-foreground", code: "rounded-sm bg-muted px-1 font-mono text-xs", codeBlockCode: "font-mono text-(length:--text-code)", image: replyImage };

/** When each thought was seen going and ended, by session and step id: a thought read back from history has no time to tell. */
const thoughts = recent<string, { from: number; to?: number }>(256);

/** `id` keeps its open state: unique in the session. While it streams it is the running row, with the seconds it has taken; done, the time it took. */
function Thought(props: { step: ReasoningUIPart; id: string }) {
  const scope = ToolScope();
  const shown = disclosure(scope);
  const open = () => shown.opened(props.id) ?? false;
  const streaming = () => props.step.state === "streaming";
  const now = ticking(streaming);
  const key = `${scope?.session ?? ""}:${props.id}`;
  const took = () => {
    const at = now();
    const span = thoughts.get(key) ?? (streaming() ? thoughts.set(key, { from: at }) : undefined);
    if (!span) return undefined;
    if (!streaming()) span.to ??= at;
    const seconds = Math.floor(((span.to ?? at) - span.from) / 1000);
    return seconds >= 1 ? elapsed(seconds) : undefined;
  };
  return (
    <Row
      icon={icon.thinking}
      title={streaming() ? "Thinking" : "Thought"}
      running={streaming()}
      status={took()}
      detail={<TextView selectable markdown={props.step.text} options={{ streaming: streaming() }} classes={thought} />}
      open={open()}
      onToggle={() => shown.choose(props.id, !open())}
    />
  );
}

/** A call's row, or a thought's (`id` keeps a thought's open state; a call keeps its by its own id). */
export function StepRow(props: { step: Step; id: string; onApprove: Approve }) {
  const tool = () => (isTool(props.step) ? props.step : undefined);
  const thinking = () => (isTool(props.step) ? undefined : props.step);
  return (
    <If when={tool()} else={<If when={thinking()}>{(step) => <Thought step={step()} id={props.id} />}</If>}>
      {(part) => <ToolRow part={part()} onApprove={props.onApprove} />}
    </If>
  );
}

function Steps(props: { steps: Step[]; group: string; onApprove: Approve }) {
  return (
    <Each of={props.steps} key={stepKey}>
      {(step, index) => <StepRow step={step()} id={`${props.group}:${stepKey(step(), index())}`} onApprove={props.onApprove} />}
    </Each>
  );
}

export function Work(props: { id?: string; steps: Step[]; onApprove: Approve; onHide?: () => void }) {
  const scope = ToolScope();
  const shown = disclosure(scope);
  // Named by its first step, which stays first while the group grows.
  const group = () => props.id ?? `work:${props.steps[0] ? stepKey(props.steps[0], 0) : ""}`;
  const open = () => stepsOpen(scope, group());
  const steps = () => (display().showReasoning ? props.steps : props.steps.filter(isTool));
  const live = () => steps().findLast((step) => isTool(step) && running(step));
  const label = () => (live() ? "Working…" : summary(steps()));
  return (
    <If when={steps().length > 1} else={<Steps steps={steps()} group={group()} onApprove={props.onApprove} />}>
      <Collapsible
        reveal={reveals()}
        open={open()}
        content={
          <View class="ml-1.5 border-l-(length:--hairline) border-border pl-3">
            <Steps steps={steps()} group={group()} onApprove={props.onApprove} />
            <If when={props.onHide && open() && steps().length > 12}>
              <Button label="Hide steps" variant="ghost" class="self-start" onPress={() => {
                shown.choose(group(), false);
                props.onHide?.();
              }} />
            </If>
          </View>
        }
      >
        {/* Hugs its summary, but never past the thread's width: a long summary is cut short with an ellipsis. */}
        <Pressable onPress={() => shown.choose(group(), !open())} accessibilityLabel={label()} accessibilityState={{ expanded: open() }} class={`group ${smallHeight} -mx-1.5 max-w-full flex-row items-center gap-1.5 self-start rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}>
          <Glyph icon={open() ? icon.chevronDown : icon.chevronRight} role="inline" class="text-muted-foreground" />
          <Shimmer live={!!live()} class="min-w-0 shrink">
            <Text class={`line-clamp-1 min-w-0 shrink text-sm text-muted-foreground ${hover("group-hover:text-foreground")}`}>{label()}</Text>
          </Shimmer>
        </Pressable>
      </Collapsible>
    </If>
  );
}
