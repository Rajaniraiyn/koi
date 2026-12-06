// The agent's to-do list beside the conversation: its latest (of any turn), how
// far it got, why it last changed (Codex says), and every step, following the
// agent live as the card over the composer does (src/components/todos.tsx).
import { Scroll, Text, View } from "nsh";
import { ListTodo } from "nsh-icon-lucide";
import { latestPlan, progressOf, TodoList } from "../components/todos";
import type { Host } from "../host";
import { State } from "./parts";

export function PlanPanel(props: { host: Host; session: string }) {
  const plan = () => latestPlan(props.host.chat(props.session).messages);
  return (
    <If
      when={plan()}
      else={<State icon={ListTodo} title="No plan yet" detail="The agent has made no plan in this session yet." />}
    >
      {(shown) => (
        <View accessibilityLabel="Plan panel" class="flex-1">
          <View accessibilityLiveRegion="polite" class="gap-0.5 border-b border-border px-4 py-3">
            <Text class="text-sm font-medium text-foreground tabular-nums">
              {progressOf(shown().todos).done} of {shown().todos.length} done
            </Text>
            <Text class="line-clamp-2 text-xs text-muted-foreground">{progressOf(shown().todos).current?.text ?? "Every step is done"}</Text>
          </View>
          <Scroll class="flex-1" contentClass="gap-3 px-4 py-3">
            <If when={shown().explanation}>{(why) => <Text class="text-sm text-muted-foreground">{why()}</Text>}</If>
            <TodoList todos={shown().todos} />
          </Scroll>
        </View>
      )}
    </If>
  );
}
