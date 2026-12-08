// A conversation whose agent woke itself: a prompt and a reply with two background subagent runs, then three autonomous
// replies (one run, one that failed, three at once). Static messages over the preview host; "Fail the audit" turns the
// first run's record failed, to see a divider follow its live run.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../ui/button";
import { Conversation } from "./conversation";
import { panelsIn, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";

const desk = previewHost();
const start = Date.now() - 20 * 60_000;
const minutes = (n: number) => start + n * 60_000;

const run = (id: string, description: string, status: "done" | "failed", result: string, at: number): AgentMessage["parts"] => [
  { type: "tool-Agent", toolCallId: id, state: "output-available", input: { description, prompt: `${description}.`, subagent_type: "general-purpose", run_in_background: true }, output: { status: "async_launched", agentId: id, description, prompt: `${description}.`, outputFile: `/tmp/${id}.out` } },
  {
    type: "data-subagent", id,
    data: { status, background: true, startedAt: at, endedAt: at + 95_000, description, prompt: `${description}.`, ...(status === "failed" ? { error: result } : { result }) },
  },
];
const text = (id: string, words: string): AgentMessage => ({ id, role: "assistant", parts: [{ type: "text", text: words }] });
const wake = (id: string, runs: { toolCallId: string; name: string; status: "done" | "failed" | "stopped" }[], at: number, words: string): AgentMessage => ({
  id, role: "assistant", parts: [{ type: "data-wake", data: { cause: "subagent", runs, at } }, { type: "text", text: words }],
});

const audit = signal<"done" | "failed">("done");
const messages = () => {
  const first = run("audit", "Audit the migrations", audit(), "The migrations are consistent.", minutes(1));
  const second = run("lint", "Lint the docs", "done", "Two typos fixed.", minutes(1));
  const flaky = run("flaky", "Run the flaky suite", "failed", "Timed out after 90s.", minutes(8));
  const third = run("types", "Check the types", "done", "No errors.", minutes(12));
  const fourth = run("bench", "Benchmark the parser", "done", "12% faster.", minutes(12));
  const list: AgentMessage[] = [
    { id: "ask", role: "user", parts: [{ type: "text", text: "Audit the migrations and lint the docs in the background." }] },
    { id: "started", role: "assistant", parts: [...first, ...second, { type: "text", text: "Both are running; I will report when they finish." }] },
    wake("w1", [{ toolCallId: "audit", name: "Audit the migrations", status: "done" }], minutes(3), "The audit found nothing out of order."),
    { id: "more", role: "assistant", parts: [...flaky, { type: "text", text: "Started the flaky suite." }] },
    wake("w2", [{ toolCallId: "flaky", name: "Run the flaky suite", status: "failed" }], minutes(10), "The suite timed out; I will retry it with a longer limit."),
    { id: "last", role: "assistant", parts: [...third, ...fourth] },
    wake("w3", [
      { toolCallId: "types", name: "Check the types", status: "done" },
      { toolCallId: "bench", name: "Benchmark the parser", status: "done" },
      { toolCallId: "lint", name: "Lint the docs", status: "done" },
    ], minutes(14), "Types are clean, the parser is 12% faster, and the docs are tidy."),
  ];
  return list;
};
const host: Host = { ...desk, chat: () => ({ messages: messages(), status: "ready", error: undefined }) };
const session = signal<string>();
void host.createSession("/work").then(session.set);
const opened = () => {
  const shown = requested();
  const panel = shown && panelsIn(shown.host, shown.workspace).panels[shown.key];
  return shown && panel?.kind === "subagent" ? { workspace: shown.workspace, panel } : undefined;
};

mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1">
      <View class="flex-row items-center gap-2 px-4 py-1">
        <Button label="Fail the audit" variant="ghost" onPress={() => audit.set("failed")} />
        <Text class="text-xs text-muted-foreground">{`Opened: ${opened()?.panel.toolCallId ?? "none"}`}</Text>
      </View>
      <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
    </View>
    <If when={opened()}>
      {(shown) => (
        <View accessibilityLabel="Subagent panel" class="w-96 border-l-(length:--hairline) border-border">
          <SubagentPanel host={host} workspace={shown().workspace} session={session()} panel={shown().panel} />
        </View>
      )}
    </If>
  </View>
));
