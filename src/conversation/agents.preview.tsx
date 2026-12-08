// A reply's agents: an earlier reply with one subagent and one delegated task, then a reply splitting a release across
// two subagents and seven tasks delegated to other machines, one in each state (queued, running, blocked on a question,
// blocked on an approval, done, failed, unreachable), a delegating call that failed and the machines tool as rows.
// Static messages over the preview host (echo data only); "studio" is a fake machine whose sessions are canned and
// whose answers and approvals are written under the bar, "atelier" is a machine this device does not list. The panel
// a card opens shows beside the conversation; "Studio offline" makes studio give up its link.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import type { Question } from "../harness/question";
import type { Connection, Host } from "../host";
import type { AgentMessage, AgentPart, Subagent } from "../host/messages";
import { shown } from "../app/nav";
import { type Panel, panelsIn, requested } from "../panels";
import { DelegatedPanel } from "../panels/delegated";
import { SubagentPanel } from "../panels/subagent";
import { Button } from "../ui/button";
import { Conversation } from "./conversation";
import { useRemoteHosts } from "./remotes";

const start = Date.now() - 6 * 60_000;
const at = (seconds: number) => start + seconds * 1000;
const studio = { hostId: "studio-id", machineName: "studio", os: "linux" };

const native = (id: string, description: string, info: Partial<Subagent>): AgentPart[] => [
  { type: "dynamic-tool", toolName: "Task", toolCallId: id, state: "input-available", input: { description, prompt: `${description}.` } },
  { type: "data-subagent", id, data: { status: "running", startedAt: at(0), description, prompt: `${description}.`, ...info } },
];
const delegated = (id: string, description: string, info: Partial<Subagent>): AgentPart[] => [
  { type: "dynamic-tool", toolName: "delegate_task", toolCallId: id, state: "output-available", input: { machine: info.remote?.machineName ?? "studio", task: description }, output: { taskId: id } },
  { type: "data-subagent", id, data: { status: "running", startedAt: at(10), description, prompt: `${description}.`, origin: "delegated", remote: studio, ...info } },
];
const say = (text: string): AgentPart => ({ type: "text", text });

const messages = (): AgentMessage[] => [
  { id: "u1", role: "user", parts: [say("Check the changelog here and build the docs on studio.")] },
  {
    id: "r1", role: "assistant", parts: [
      ...native("old-native", "Check the changelog", { status: "done", endedAt: at(40), result: "The changelog lists every merged change." }),
      ...delegated("old-remote", "Build the docs", { status: "done", endedAt: at(70), remote: { ...studio, sessionId: "s-docs" }, result: "The docs build cleanly.", usage: { totalTokens: 8200, costUsd: 0.12 } }),
      say("Both are done."),
    ],
  },
  { id: "u2", role: "user", parts: [say("Split the release checks across the machines.")] },
  {
    id: "r2", role: "assistant", parts: [
      say("Splitting the release checks."),
      { type: "dynamic-tool", toolName: "machines", toolCallId: "list", state: "output-available", input: {}, output: { machines: ["studio", "atelier"] } },
      ...native("read", "Read the release notes", { summary: "Reading CHANGELOG.md" }),
      ...native("lint", "Lint the docs", { status: "done", endedAt: at(50), result: "Two typos fixed.", usage: { totalTokens: 3100 } }),
      ...delegated("queue", "Package the Linux build", {}),
      ...delegated("suite", "Run the integration suite", { remote: { ...studio, sessionId: "s-run" }, summary: "Running the integration suite (42/120)", usage: { totalTokens: 12_400, costUsd: 0.31 } }),
      ...delegated("ask", "Check the signing setup", { remote: { ...studio, sessionId: "s-ask" }, blocked: "question" }),
      ...delegated("approve", "Clean the build cache", { remote: { ...studio, sessionId: "s-approve" }, blocked: "approval" }),
      ...delegated("bench", "Benchmark the parser", { status: "done", endedAt: at(200), remote: { ...studio, sessionId: "s-bench" }, result: "The parser is 12% faster.", usage: { totalTokens: 20_100, costUsd: 0.44 } }),
      ...delegated("arm", "Build for arm64", { status: "failed", endedAt: at(90), remote: { ...studio, sessionId: "s-arm" }, error: "cargo build failed: linker `aarch64-linux-gnu-gcc` not found" }),
      ...delegated("mac", "Notarize the macOS app", { remote: { hostId: "atelier-id", machineName: "atelier", os: "macos", sessionId: "s-mac" }, link: "offline", summary: "Uploaded the app; waiting for Apple (3/5)" }),
      { type: "dynamic-tool", toolName: "delegate_task", toolCallId: "nas", state: "output-error", input: { machine: "nas", task: "Archive the artifacts" }, errorText: "No machine named nas" },
      say("Seven tasks are out; two need you."),
    ],
  },
];

const signing: Question = { id: "identity", header: "Identity", question: "Which signing identity should I use?", multiSelect: false, allowCustom: false, required: true, options: [{ label: "Developer ID" }, { label: "Ad hoc" }] };
const remoteChats: Record<string, AgentMessage[]> = {
  "s-run": [
    { id: "p", role: "user", parts: [say("Run the integration suite.")] },
    { id: "a", role: "assistant", parts: [say("Running the suite now."), { type: "tool-bash", toolCallId: "run", state: "input-available", input: { command: "cargo test --test integration" } }] },
  ],
  "s-ask": [
    { id: "p", role: "user", parts: [say("Check the signing setup.")] },
    { id: "a", role: "assistant", parts: [say("I need to know one thing."), { type: "data-question", id: "q-sign", data: { status: "pending", questions: [signing] } }] },
  ],
  "s-approve": [
    { id: "p", role: "user", parts: [say("Clean the build cache.")] },
    { id: "a", role: "assistant", parts: [{ type: "tool-bash", toolCallId: "clean", state: "approval-requested", input: { command: "rm -rf target/cache" }, approval: { id: "ask-clean" } }] },
  ],
};

const asked = signal<string[]>([]);
const link = signal<Connection>("connected");
const base = previewHost({ name: "studio" });
const studioHost: Host = {
  ...base,
  id: "studio-id",
  name: "studio",
  retainChat: undefined,
  connection: link,
  chat: (session) => ({ messages: remoteChats[session] ?? [], status: session === "s-run" ? "streaming" : "ready", error: undefined }),
  async answerQuestion(session, requestId, reply) {
    asked.update((all) => [...all, `answered ${session} ${requestId} ${JSON.stringify(reply)}`]);
  },
  async approve(session, approvalId, decision) {
    asked.update((all) => [...all, `approved ${session} ${approvalId} ${String(decision)}`]);
  },
};
useRemoteHosts((id) => (id === studioHost.id ? studioHost : undefined));

const desk = previewHost();
// The reply is the turn being written, so its own subagent reads as running.
const host: Host = { ...desk, chat: () => ({ messages: messages(), status: "streaming", error: undefined }) };
const session = signal<string>();
void host.createSession("/work").then(session.set);

const opened = () => {
  const request = requested();
  const panel = request && panelsIn(request).panels[request.key];
  return request && panel ? { workspace: request.workspace, key: request.key, panel } : undefined;
};
const delegatedOf = (panel: Panel) => (panel.kind === "delegated" ? panel : undefined);
const subagentOf = (panel: Panel) => (panel.kind === "subagent" ? panel : undefined);

mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1">
      <View class="flex-row flex-wrap items-center gap-2 px-4 py-1">
        <Button label={link() === "offline" ? "Studio online" : "Studio offline"} variant="ghost" onPress={() => link.set(link() === "offline" ? "connected" : "offline")} />
        <Text class="text-xs text-muted-foreground">{`Shown: ${shown()?.id === session() ? "parent" : "none"}`}</Text>
        <Text class="text-xs text-muted-foreground">{`Opened: ${opened()?.key ?? "none"}`}</Text>
      </View>
      <View accessibilityLabel="Calls" class="px-4">
        <Each of={asked()} key="index">{(line) => <Text class="text-xs text-muted-foreground">{line()}</Text>}</Each>
      </View>
      <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
    </View>
    <If when={opened()}>
      {(shownPanel) => (
        <View accessibilityLabel="Agent panel" class="flex-1 border-l-(length:--hairline) border-border">
          <If
            when={delegatedOf(shownPanel().panel)}
            else={<If when={subagentOf(shownPanel().panel)}>{(panel) => <SubagentPanel host={host} workspace={shownPanel().workspace} session={session()} panel={panel()} />}</If>}
          >
            {(panel) => <DelegatedPanel host={host} workspace={shownPanel().workspace} session={session()} panel={panel()} />}
          </If>
        </View>
      )}
    </If>
  </View>
));
