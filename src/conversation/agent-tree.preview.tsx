// A reply's agents as a tree: a plan that started agents, which started agents in turn, five levels down, with a task it
// delegated to another machine under one of them, in every state; and "Many agents", sixty of them, for the cost of a big
// tree. Static messages over the preview host (echo data only). The panel a card opens shows beside the conversation.
import { mount, signal, Text, View } from "nsh";
import type { Host } from "../host";
import type { AgentMessage, AgentPart, Subagent } from "../host/messages";
import { type Panel, panelsIn, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";
import { Button } from "../ui/button";
import { previewHost } from "../preview";
import { Conversation } from "./conversation";

const start = Date.now() - 6 * 60_000;
const at = (seconds: number) => start + seconds * 1000;
const studio = { hostId: "studio-id", machineName: "studio", os: "linux", sessionId: "s-build" };

/** An agent as the reply holds it: its call (a step of the agent that made it) and its run's record. */
const agent = (id: string, description: string, info: Partial<Subagent> = {}): AgentPart[] => [
  {
    type: "dynamic-tool", toolName: "Task", toolCallId: id, state: "input-available", input: { description, prompt: `${description}.` },
    ...(info.parentRunId ? { callProviderMetadata: { koi: { parentToolCallId: info.parentRunId } } } : {}),
  },
  { type: "data-subagent", id, data: { status: "running", startedAt: at(0), description, prompt: `${description}.`, ...info } },
];
const say = (text: string): AgentPart => ({ type: "text", text });

/** A plan five levels deep: the main agent's Plan, its Port, then Reads, Indexes, Explain, Cache. */
const deep = (): AgentMessage[] => [
  { id: "u1", role: "user", parts: [say("Migrate the database layer.")] },
  {
    id: "r1", role: "assistant", parts: [
      say("Splitting the migration across agents."),
      ...agent("plan", "Plan the migration", { summary: "Waiting on the port and the build" }),
      ...agent("schema", "Audit the schema", { parentRunId: "plan", status: "done", endedAt: at(40), result: "Four tables need new indexes." }),
      ...agent("port", "Port the queries", { parentRunId: "plan", summary: "Porting the report queries" }),
      ...agent("reads", "Port the read paths", { parentRunId: "port", summary: "Reading the repository layer" }),
      ...agent("indexes", "Check the indexes", { parentRunId: "reads", summary: "Comparing plans" }),
      ...agent("explain", "Explain the slow queries", { parentRunId: "indexes", summary: "Running EXPLAIN on 12 queries" }),
      ...agent("cache", "Warm the plan cache", { parentRunId: "explain", status: "failed", endedAt: at(120), error: "The cache is full" }),
      ...agent("tests", "Review the tests", { parentRunId: "plan", status: "failed", endedAt: at(90), error: "Two suites do not compile" }),
      {
        type: "dynamic-tool", toolName: "delegate_task", toolCallId: "build", state: "output-available", input: { machine: "studio", task: "Build and test on Linux" }, output: { taskId: "build" },
        callProviderMetadata: { koi: { parentToolCallId: "plan" } },
      },
      { type: "data-subagent", id: "build", data: { status: "running", startedAt: at(20), description: "Build and test on Linux", origin: "delegated", parentRunId: "plan", remote: studio, blocked: "approval" } },
      ...agent("lint", "Lint the docs", { status: "done", endedAt: at(50), result: "Two typos fixed." }),
      say("The plan is running."),
    ],
  },
];

/** Sixty agents: six plans of nine. */
const many = (): AgentMessage[] => [
  { id: "u1", role: "user", parts: [say("Audit every package.")] },
  {
    id: "r1", role: "assistant", parts: [
      say("Auditing the packages."),
      ...Array.from({ length: 6 }, (_, plan) => [
        ...agent(`p${plan}`, `Audit package ${plan + 1}`, { summary: "Splitting it" }),
        ...Array.from({ length: 9 }, (_, leaf) => agent(`p${plan}-${leaf}`, `Check file ${plan + 1}.${leaf + 1}`, { parentRunId: `p${plan}`, ...(leaf % 4 === 0 ? { status: "done" as const, endedAt: at(30) } : {}) })).flat(),
      ]).flat(),
      say("Sixty agents are out."),
    ],
  },
];

const shownSet = signal<"deep" | "many">("deep");
const desk = previewHost();
const host: Host = { ...desk, chat: () => ({ messages: shownSet() === "deep" ? deep() : many(), status: "streaming", error: undefined }) };
const session = signal<string>();
void host.createSession("/work").then(session.set);

const opened = () => {
  const request = requested();
  const panel = request && panelsIn(request).panels[request.key];
  return request && panel ? { workspace: request.workspace, key: request.key, panel } : undefined;
};
const subagentOf = (panel: Panel) => (panel.kind === "subagent" ? panel : undefined);

mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1">
      <View class="flex-row flex-wrap items-center gap-2 px-4 py-1">
        <Button label={shownSet() === "deep" ? "Many agents" : "Deep tree"} variant="ghost" onPress={() => shownSet.set(shownSet() === "deep" ? "many" : "deep")} />
        <Text class="text-xs text-muted-foreground">{`Opened: ${opened()?.key ?? "none"}`}</Text>
      </View>
      <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
    </View>
    <If when={opened()}>
      {(shownPanel) => (
        <View accessibilityLabel="Agent panel" class="flex-1 border-l-(length:--hairline) border-border">
          <If when={subagentOf(shownPanel().panel)}>{(panel) => <SubagentPanel host={host} workspace={shownPanel().workspace} session={session()} panel={panel()} />}</If>
        </View>
      )}
    </If>
  </View>
));
