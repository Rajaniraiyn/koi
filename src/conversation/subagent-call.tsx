// A subagent's call (Claude's Agent, Codex's spawned agent): its run in a line (a
// turning ring while it runs, its name, how many steps, how long), its last step
// under it while it runs, Open into its panel; opening the row shows its task
// and its report. Outside a session, or before its run is known, the call as any
// other.
import { computed, signal, Text, View } from "nsh";
import { Bot } from "nsh-icon-lucide";
import { subagentRun, type ToolPart } from "../host/messages";
import { openPanel } from "../panels";
import { Button } from "../ui/button";
import type { Approve } from "./approval";
import { Row } from "./row";
import { runFacts, runLive, stepsSaid, subagentStates, ticking } from "./runs";
import { ToolScope, workspaceIn } from "./scope";
import { words } from "./tool-blocks";
import { ToolRow } from "./tool-row";

export function SubagentCall(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  // Its run is read again at each change of the chat; what the row shows follows it only as it changes (`computed`
  // keeps an equal value).
  const run = () => (scope ? subagentRun(scope.host.chat(scope.session).messages, props.part.toolCallId) : undefined);
  const live = computed(() => {
    const shown = run();
    return !!scope && !!shown && runLive(scope, shown);
  });
  const now = ticking(() => live() && run()?.info?.status === "running");
  const facts = () => {
    const shown = run();
    return shown ? runFacts(shown, live(), now(), workspaceIn(scope)) : undefined;
  };
  const opened = signal(false);
  const report = computed(() => run()?.info?.result ?? run()?.info?.error);
  const prompt = computed(() => run()?.info?.prompt);
  return (
    <If when={facts()} else={<ToolRow part={props.part} onApprove={props.onApprove} />}>
      {(each) => (
        <View class="gap-0.5">
          <View class="flex-row items-center gap-2">
            <View class="min-w-0 flex-1">
              <Row
                icon={Bot}
                title={each().type && each().type !== each().name ? `${each().type}: ${each().name}` : each().name}
                running={each().status === "running"}
                failed={each().status === "failed"}
                status={[subagentStates[each().status], each().steps ? stepsSaid(each().steps) : "", each().took ?? ""].filter(Boolean).join(" · ")}
                detail={
                  prompt() || report() ? (
                    <View class="gap-2">
                      <If when={prompt()}>{(text) => <Text class="line-clamp-4 text-sm text-muted-foreground">{text()}</Text>}</If>
                      <If when={report()}>{(text) => words(text())}</If>
                    </View>
                  ) : undefined
                }
                open={opened()}
                onToggle={() => opened.set(!opened())}
              />
            </View>
            <Button
              label="Open"
              variant="ghost"
              accessibilityLabel={`Open ${each().name}`}
              onPress={() => scope && openPanel(scope.host, scope.session, { kind: "subagent", toolCallId: props.part.toolCallId })}
              class="px-2"
            />
          </View>
          <If when={each().status === "running" ? each().last : undefined}>
            {(last) => <Text class="line-clamp-1 pl-6 text-xs text-muted-foreground">{last()}</Text>}
          </If>
        </View>
      )}
    </If>
  );
}
