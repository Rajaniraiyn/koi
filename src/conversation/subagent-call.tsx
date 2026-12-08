// A subagent call (Claude's Agent, Codex's spawnAgent) as its run; falls back to a plain tool row without a known run.
import { computed, Text, View } from "nsh";
import { Bot } from "nsh-icon-lucide";
import { subagentRun, type ToolPart } from "../host/messages";
import { openPanel } from "../panels";
import { Button } from "../ui/button";
import type { Approve } from "./approval";
import { disclosure } from "./disclosure";
import { Row } from "./row";
import { runFacts, runLive, stepsSaid, subagentStates, ticking } from "./runs";
import { ToolScope, workspaceIn } from "./scope";
import { words } from "./tool-blocks";
import { ToolRow } from "./tool-row";

export function SubagentCall(props: { part: ToolPart; onApprove: Approve }) {
  const scope = ToolScope();
  const run = computed(() => {
    if (!scope) return undefined;
    const row = scope.rowMessages?.();
    const messages = scope.host.chat(scope.session).messages;
    if (!row) return subagentRun(messages, props.part.toolCallId);
    const latest = messages.at(-1);
    return (latest && latest.id !== row.at(-1)?.id ? subagentRun([latest], props.part.toolCallId) : undefined)
      ?? subagentRun(row, props.part.toolCallId);
  });
  const live = computed(() => {
    const shown = run();
    return !!scope && !!shown && runLive(scope, shown);
  });
  const now = ticking(() => live() && run()?.info?.status === "running");
  const facts = computed(() => {
    const shown = run();
    return shown ? runFacts(shown, live(), now, workspaceIn(scope)) : undefined;
  });
  const choices = disclosure(scope);
  const opened = () => choices.opened(props.part.toolCallId) ?? false;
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
                onToggle={() => choices.choose(props.part.toolCallId, !opened())}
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
          {/* Its line is there from the run's start, so its first step fills it rather than pushing the thread down. */}
          <If when={each().status === "running"}>
            <Text class="line-clamp-1 pl-6 text-xs text-muted-foreground">{each().last ?? "Starting…"}</Text>
          </If>
        </View>
      )}
    </If>
  );
}
