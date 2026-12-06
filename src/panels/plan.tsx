// The agent's to-do list beside the conversation: its latest (of any turn), how
// far it got, why it last changed (Codex says), and every step, following the
// agent live as the card over the composer does (conversation/todos.tsx).
import { Scroll, Text, View } from "nsh";
import { ListTodo } from "nsh-icon-lucide";
import { latestPlan, progressOf, TodoList } from "../conversation/todos";
import { definePanel, messagesIn, type Where } from "./kind";
import { State } from "./parts";

/** The agent's plan, a workspace's one. */
export type PlanData = { kind: "plan" };

/** The latest plan of the session shown. */
const planIn = (where: Where) => latestPlan(messagesIn(where));

/** The plan of the session shown: another session shown, it shows that one's. */
export function PlanPanel(props: Where & { panel: PlanData }) {
  const plan = () => planIn(props);
  return (
    <If
      when={plan()}
      else={<State icon={ListTodo} title="No plan yet" detail={props.session ? "The agent has made no plan in this session yet." : "A session's plan shows here once its agent makes one."} />}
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

export const planPanel = definePanel<PlanData>({
  kind: "plan",
  name: "Plan",
  icon: ListTodo,
  Content: PlanPanel,
  tile: {
    hint: (where) => {
      const plan = planIn(where);
      return plan ? `${progressOf(plan.todos).done} of ${plan.todos.length} steps done` : "";
    },
    offered: (where) => !!planIn(where),
    panel: () => ({ kind: "plan" }),
  },
});
