// A step's row (a call or a thought), and a group of consecutive steps folded under a summary ("Ran 3 commands and
// changed 2 files"), as the subagent panel shows a run. Open states live in the disclosure store, so they survive the
// list reusing a cell for another turn.
import type { ReasoningUIPart } from "ai";
import { Text, View } from "nsh";
import { TextView } from "nsh/base";
import { display } from "../theme/preferences";
import type { Approve } from "./approval";
import { changesOf } from "./file-changes";
import { disclosure, stepsOpen } from "./disclosure";
import { running } from "./fold";
import { recent } from "./recent";
import { replyImage } from "./reply-image";
import { Row } from "./row";
import { ToolScope } from "./scope";
import { isTool, type Step, stepKey } from "./segments";
import { duration, runningSince } from "../ui/time";
import { ToolRow } from "./tool-row";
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
  const key = `${scope?.session ?? ""}:${props.id}`;
  // Seen streaming, it counts from then, live; once it ends, the span it took. One seen only after it ended says none.
  const took = () => {
    const live = streaming();
    const span = thoughts.get(key) ?? (live ? thoughts.set(key, { from: Date.now() }) : undefined);
    if (!span) return undefined;
    const to = live ? runningSince(span.from) : (span.to ??= Date.now());
    return to - span.from >= 1000 ? duration(to - span.from) : undefined;
  };
  return (
    <Row
      icon={icon.thinking}
      title={streaming() ? "Thinking" : "Thought"}
      running={streaming()}
      status={took()}
      detail={() => <TextView selectable markdown={props.step.text} options={{ streaming: streaming() }} classes={thought} />}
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

/** Consecutive steps: one row alone, else a row that says what they did ("Read 2 files and ran a command"), opening onto
 * them on its hairline. While one runs the row spins and its words shimmer; the turn's own line says how long it works. */
export function Work(props: { id?: string; steps: Step[]; onApprove: Approve; onHide?: () => void }) {
  const scope = ToolScope();
  const shown = disclosure(scope);
  // Named by its first step, which stays first while the group grows.
  const group = () => props.id ?? `work:${props.steps[0] ? stepKey(props.steps[0], 0) : ""}`;
  const steps = () => (display().showReasoning ? props.steps : props.steps.filter(isTool));
  const open = () => stepsOpen(scope, group(), steps().length);
  const live = () => steps().some((step) => (isTool(step) ? running(step) : step.state === "streaming"));
  return (
    <If when={steps().length > 1} else={<Steps steps={steps()} group={group()} onApprove={props.onApprove} />}>
      <Row
        icon={icon.stack}
        title={summary(steps())}
        // Open, its running step spins; closed, the row does.
        running={live() && !open()}
        indent="nest"
        open={open()}
        onToggle={() => shown.choose(group(), !open())}
        detail={() => (
          <View>
            <Steps steps={steps()} group={group()} onApprove={props.onApprove} />
            <If when={props.onHide && steps().length > 12}>
              <Button label="Hide steps" variant="ghost" size="small" class="self-start" onPress={() => {
                shown.choose(group(), false);
                props.onHide?.();
              }} />
            </If>
          </View>
        )}
      />
    </If>
  );
}
