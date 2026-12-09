// The turn's latest to-do list (Claude's TodoWrite, Codex's update_plan), the top card of the composer's tray: a steer
// the next prompt sends lands on it. Desktops and web can also open it as a panel (src/panels/plan.tsx); phones expand
// in place since a sheet would cover the conversation.
import { signal, Text, View } from "nsh";
import { Button as Pressable, Collapsible } from "nsh/base";
import type { Host } from "../host";
import { type AgentMessage, type AgentPart, parentOf } from "../host/messages";
import { openPanel } from "../panels";
import { Glyph, Icon } from "../ui/glyph";
import { TrayCard } from "../composer/tray";
import { paced } from "../ui/motion";
import { iconSize, small } from "../ui/scale";
import { cells } from "../lib/traits";
import { focusRing, press } from "../ui/states";
import { IconButton } from "../ui/button";
import * as icon from "../ui/icon";

type TodoStatus = "pending" | "in_progress" | "completed";
export type Todo = { text: string; status: TodoStatus };
export type Plan = { toolCallId: string; todos: Todo[]; explanation?: string };

/** The list a main-agent call writes, once its input is whole. Memoized per part so streaming elsewhere changes nothing. */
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

export function latestPlan(messages: AgentMessage[]): Plan | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const parts = messages[index].parts;
    for (let at = parts.length - 1; at >= 0; at--) {
      const plan = planIn(parts[at]);
      if (plan) return plan;
    }
  }
}

/** The latest list after the last prompt; a new turn starts without one. */
export function turnPlan(messages: AgentMessage[]) {
  return latestPlan(messages.slice(messages.findLastIndex((message) => message.role === "user") + 1));
}

export function progressOf(todos: Todo[]) {
  const done = todos.filter((todo) => todo.status === "completed").length;
  const current = todos.find((todo) => todo.status === "in_progress") ?? todos.find((todo) => todo.status === "pending");
  return { done, total: todos.length, current };
}

export const summaryOf = (todos: Todo[]) => {
  const { done, total, current } = progressOf(todos);
  return `${done} of ${total} · ${current?.text ?? "Done"}`;
};

const marks: Record<TodoStatus, string> = { pending: icon.pending, in_progress: icon.inProgress, completed: icon.done };
const said: Record<TodoStatus, string> = { pending: "To do", in_progress: "In progress", completed: "Done" };
/** Each status's mark and words: the step under way stands out, the done ones step back. */
const ink: Record<TodoStatus, { mark: string; text: string }> = {
  pending: { mark: "text-faint", text: "text-foreground/80" },
  in_progress: { mark: "text-primary", text: "font-medium text-foreground" },
  completed: { mark: "text-up", text: "text-muted-foreground line-through" },
};

export function TodoList(props: { todos: Todo[] }) {
  const eased = `transition-colors ${paced.state} motion-reduce:transition-none`;
  return (
    <View accessibilityLabel="To-dos" class="gap-1.5">
      <Each of={props.todos} key="index">
        {(todo) => (
          <View accessibilityLabel={`${said[todo().status]}: ${todo().text}`} class="flex-row items-start gap-2">
            <Icon icon={marks[todo().status]} size={iconSize.inline} class={`mt-0.5 ${eased} ${ink[todo().status].mark}`} />
            <Text class={`shrink text-sm ${eased} ${ink[todo().status].text}`}>
              {todo().text}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

// Plans the user closed, by session; reopens when the agent writes another.
const closed = signal<Record<string, string>>({});
const opened = signal<Record<string, boolean>>({});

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
        <TrayCard label="Plan">
          <Collapsible
            reveal
            open={open()}
            content={
              <View class="gap-2 border-t-(length:--hairline) border-line px-3.5 pt-2 pb-3">
                <If when={shown().explanation}>{(why) => <Text class="text-xs text-muted-foreground">{why()}</Text>}</If>
                <TodoList todos={shown().todos} />
              </View>
            }
          >
            <View class="flex-row items-center gap-1 py-1 pr-1.5 pl-1">
              <Pressable
                onPress={toggle}
                accessibilityLabel={`Plan: ${summaryOf(shown().todos)}`}
                accessibilityState={{ expanded: open() }}
                class={`${small} min-w-0 flex-1 flex-row items-center gap-2 rounded-(--radius) px-2.5 ${press.fill()} ${focusRing}`}
              >
                <Icon icon={icon.plan} size={iconSize.inline} class="text-muted-foreground" />
                <Text class="text-xs font-medium text-foreground tabular-nums">
                  {progressOf(shown().todos).done} of {shown().todos.length}
                </Text>
                <Text class="line-clamp-1 shrink text-xs text-muted-foreground">{progressOf(shown().todos).current?.text ?? "Done"}</Text>
                <Glyph icon={open() ? icon.chevronUp : icon.chevronDown} role="mark" class="ml-auto text-faint" />
              </Pressable>
              {/* Every layout has panels (beside the conversation, or the stacked layout's page): only a terminal has none. */}
              <If when={!cells}>
                <IconButton kind="chip" icon={icon.panelRight} label="Open plan in panel" onPress={() => openPanel(props.host, props.session, { kind: "plan" })} />
              </If>
              <IconButton kind="chip" icon={icon.close} label="Close plan" onPress={() => closed.update((all) => ({ ...all, [props.session]: shown().toolCallId }))} />
            </View>
          </Collapsible>
        </TrayCard>
      )}
    </If>
  );
}
