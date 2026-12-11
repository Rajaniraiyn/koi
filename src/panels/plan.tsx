import { Scroll, Text, View } from "nsh";
import { Empty } from "../ui/empty";
import { latestPlan, progressOf, TodoList } from "../conversation/todos";
import { useChatLease } from "../conversation/scope";
import { z } from "zod";
import { definePanel, messagesIn, type Where } from "./kind";
import * as icon from "../ui/icon";

type PlanData = { kind: "plan" };

/** The latest plan of the session shown. */
const planIn = (where: Where) => latestPlan(messagesIn(where));

export function PlanPanel(props: Where & { panel: PlanData }) {
  useChatLease(() => props.host, () => props.session);
  const plan = () => planIn(props);
  return (
    <If
      when={plan()}
      else={<Empty icon={icon.plan} title="No plan yet" detail={props.session ? "The agent has made no plan in this session yet." : "A session's plan shows here once its agent makes one."} />}
    >
      {(shown) => (
        <View accessibilityLabel="Plan panel" class="flex-1">
          <View accessibilityLiveRegion="polite" class="gap-0.5 border-b-(length:--hairline) border-border px-4 py-3">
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
  icon: icon.plan,
  data: z.object({ kind: z.literal("plan") }),
  follows: () => true,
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
