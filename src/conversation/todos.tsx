// The agent's to-do list over the composer, as T3 Code and opencode keep it in
// view: Claude Code's TodoWrite and Codex's plan (`update_plan`), each update
// a call of its own in the reply (src/components/tool.tsx draws each there),
// the latest of the turn shown here live. Closed it is one line, how far it
// got and the step in hand ("2 of 3 · Fixing the bug"); pressed, it opens to
// the whole list, each step's mark easing to its new state as the agent moves
// on (at once with reduced motion). It stays once the turn ends, until the next
// prompt's turn or the user closes it; on the desktops and the web it also
// opens as a panel beside the conversation (src/panels/plan.tsx). Phones open
// it in place: a sheet would cover the conversation it summarizes.
import { reduceMotion, signal, Text, View } from "nsh";
import { Button as Pressable, Collapsible } from "nsh/base";
import { Icon } from "nsh-icon";
import { ChevronDown, ChevronUp, Circle, CircleCheck, CircleDot, ListTodo, PanelRight, X } from "nsh-icon-lucide";
import type { Host } from "../host";
import { type AgentMessage, type AgentPart, parentOf } from "../host/messages";
import { openPanel } from "../panels";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { IconButton } from "../ui/icon-button";
import { iconSize, small } from "../ui/scale";
import { phone, terminal } from "../lib/platform";

export type TodoStatus = "pending" | "in_progress" | "completed";
/** A step: its words (the step in hand in its present tense, where the agent gave one) and how it stands. */
export type Todo = { text: string; status: TodoStatus };
/** A to-do list as one call wrote it: Codex adds why it changed. */
export type Plan = { toolCallId: string; todos: Todo[]; explanation?: string };

/**
 * The list a call of the main agent writes (Claude's TodoWrite, Codex's plan), once its input is whole; none for any
 * other part. The same part (the chat keeps a part the stream did not change) gives the same list, so the card and the
 * panel see no change while the reply streams on.
 */
export function planIn(part: AgentPart): Plan | undefined {
  if (!plans.has(part)) plans.set(part, readPlan(part));
  return plans.get(part);
}
const plans = new WeakMap<AgentPart, Plan | undefined>();

function readPlan(part: AgentPart): Plan | undefined {
  if (parentOf(part) || !("state" in part) || part.state === "input-streaming") return;
  if (part.type === "tool-TodoWrite") {
    const todos = (part.input?.todos ?? []).map((todo): Todo => ({ text: (todo.status === "in_progress" && todo.activeForm) || todo.content, status: todo.status }));
    return { toolCallId: part.toolCallId, todos };
  }
  if (part.type === "tool-update_plan") {
    const todos = (part.input?.plan ?? []).map((step): Todo => ({ text: step.step, status: step.status === "inProgress" ? "in_progress" : step.status }));
    return { toolCallId: part.toolCallId, todos, explanation: part.input?.explanation ?? undefined };
  }
}

/** The latest list in `messages`, the newest first. */
export function latestPlan(messages: AgentMessage[]): Plan | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const parts = messages[index].parts;
    for (let at = parts.length - 1; at >= 0; at--) {
      const plan = planIn(parts[at]);
      if (plan) return plan;
    }
  }
}

/** The latest list of the last turn (after its prompt): a new prompt's turn starts without one. */
export function turnPlan(messages: AgentMessage[]) {
  return latestPlan(messages.slice(messages.findLastIndex((message) => message.role === "user") + 1));
}

/** How far a list got, and the step it is on: the one in progress, else the next, else none (all done). */
export function progressOf(todos: Todo[]) {
  const done = todos.filter((todo) => todo.status === "completed").length;
  const current = todos.find((todo) => todo.status === "in_progress") ?? todos.find((todo) => todo.status === "pending");
  return { done, total: todos.length, current };
}

/** A list's line: "2 of 3 · Fixing the bug", or "3 of 3 · Done". */
export const summaryOf = (todos: Todo[]) => {
  const { done, total, current } = progressOf(todos);
  return `${done} of ${total} · ${current?.text ?? "Done"}`;
};

const marks: Record<TodoStatus, string> = { pending: Circle, in_progress: CircleDot, completed: CircleCheck };
const said: Record<TodoStatus, string> = { pending: "To do", in_progress: "In progress", completed: "Done" };

/** The whole list: each step's mark and words, the one in hand in full strength, those done struck through. */
export function TodoList(props: { todos: Todo[] }) {
  // Each step eases to its new look as the agent moves on, unless the system asks for less motion.
  const eased = () => (reduceMotion() ? "" : "transition-colors duration-200");
  return (
    <View accessibilityLabel="To-dos" class="gap-1.5">
      <Each of={props.todos} key="index">
        {(todo) => (
          <View accessibilityLabel={`${said[todo().status]}: ${todo().text}`} class="flex-row items-start gap-2">
            <Icon icon={marks[todo().status]} size={iconSize.small} class={`mt-0.5 ${eased()} ${todo().status === "in_progress" ? "text-primary" : todo().status === "completed" ? "text-up" : "text-faint"}`} />
            <Text class={`shrink text-sm ${eased()} ${todo().status === "completed" ? "text-muted-foreground line-through" : todo().status === "in_progress" ? "font-medium text-foreground" : "text-foreground/80"}`}>
              {todo().text}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The lists the user closed, by session: closed until the agent writes another. */
const closed = signal<Record<string, string>>({});
/** Whether each session's card is open, kept while the app runs. */
const opened = signal<Record<string, boolean>>({});

/** The turn's to-do list over the composer; nothing while the turn has none, or once the user closed it. */
export function TodoCard(props: { host: Host; session: string }) {
  const plan = () => {
    const shown = turnPlan(props.host.chat(props.session).messages);
    return shown?.todos.length && closed()[props.session] !== shown.toolCallId ? shown : undefined;
  };
  const open = () => opened()[props.session] ?? false;
  const toggle = () => opened.update((all) => ({ ...all, [props.session]: !open() }));
  return (
    <If when={plan()}>
      {(shown) => (
        <Collapsible
          reveal
          open={open()}
          accessibilityLabel="Plan"
          class="mx-1 rounded-(--radius) border border-border bg-card"
          content={
            <View class="gap-2 border-t border-line px-3 pt-2 pb-3">
              <If when={shown().explanation}>{(why) => <Text class="text-xs text-muted-foreground">{why()}</Text>}</If>
              <TodoList todos={shown().todos} />
            </View>
          }
        >
          <View class="flex-row items-center gap-1 pr-1">
            <Pressable
              onPress={toggle}
              accessibilityLabel={`Plan: ${summaryOf(shown().todos)}`}
              accessibilityState={{ expanded: open() }}
              class={`${small} min-w-0 flex-1 flex-row items-center gap-2 rounded-(--radius) px-3 active:opacity-70 ${focusRing}`}
            >
              <Icon icon={ListTodo} size={iconSize.small} class="text-muted-foreground" />
              <Text class="text-xs font-medium text-foreground tabular-nums">
                {progressOf(shown().todos).done} of {shown().todos.length}
              </Text>
              <Text class="line-clamp-1 shrink text-xs text-muted-foreground">{progressOf(shown().todos).current?.text ?? "Done"}</Text>
              <Glyph icon={open() ? ChevronUp : ChevronDown} size={iconSize.tiny} class="ml-auto text-faint" />
            </Pressable>
            <If when={!phone && !terminal}>
              <IconButton small icon={PanelRight} label="Open plan in panel" onPress={() => openPanel(props.host, props.session, { kind: "plan" })} />
            </If>
            <IconButton small icon={X} label="Close plan" onPress={() => closed.update((all) => ({ ...all, [props.session]: shown().toolCallId }))} />
          </View>
        </Collapsible>
      )}
    </If>
  );
}
