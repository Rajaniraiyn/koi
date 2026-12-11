// A remote host's history page holds a reply's agent run as its last step only (`previewSteps`): the page before the chat's own
// recent window, with "Reads of the run" counting what the conversation read of it. Opening the agent reads the whole run once.
import { mount, signal, Storage, Text, View } from "nsh";
import type { Host } from "../host";
import type { AgentMessage, AgentPart } from "../host/messages";
import { previewSteps, stepsOf } from "../host/steps";
import { type Panel, panelsIn, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";
import { previewHost } from "../preview";
import { Conversation } from "./conversation";

const run = "scan";
const steps = 5;
const say = (text: string): AgentPart => ({ type: "text", text });
const step = (index: number): AgentPart => ({
  type: "dynamic-tool", toolName: "Bash", toolCallId: `${run}-${index}`, state: "output-available", input: { command: `echo step-${index}` }, output: `step-${index}`,
  callProviderMetadata: { koi: { parentToolCallId: run } },
});
const whole: AgentMessage = {
  id: "reply", role: "assistant", parts: [
    say("Scanning the repository."),
    { type: "dynamic-tool", toolName: "Task", toolCallId: run, state: "output-available", input: { description: "Scan the repository", prompt: "Scan it." }, output: "done" },
    { type: "data-subagent", id: run, data: { status: "done", startedAt: Date.now() - 60_000, endedAt: Date.now() - 30_000, description: "Scan the repository", prompt: "Scan it.", usage: { toolUses: steps } } },
    ...Array.from({ length: steps }, (_, index) => step(index + 1)),
    say("The scan is finished."),
  ],
};
const ordinal = 1;
const page: AgentMessage[] = [{ id: "ask", role: "user", parts: [say("Scan the repository.")] }, previewSteps(whole, ordinal)];
const reads = signal(0);
const failing = (await Storage.getItem("steps")) === "fail";

const desk = previewHost();
const host: Host = {
  ...desk,
  chat: () => ({ messages: [{ id: "later", role: "user", parts: [say("Thanks.")] }], status: "ready", error: undefined }),
  historyBefore: () => 2,
  async history(_session, _before, options) {
    return { messages: options?.previews ? page : [page[0], whole] };
  },
  async steps(_session, message, at, id) {
    reads.update((count) => count + 1);
    if (failing) throw new Error("The host did not answer");
    return message === "reply" && at === ordinal ? stepsOf(whole, id) : [];
  },
};
const session = signal<string>();
void host.createSession("/work").then(session.set);

const opened = () => {
  const request = requested();
  const panel = request && panelsIn(request).panels[request.key];
  return request && panel ? { workspace: request.workspace, panel } : undefined;
};
const subagentOf = (panel: Panel) => (panel.kind === "subagent" ? panel : undefined);

mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1">
      <Text>{`Reads of the run ${reads()}`}</Text>
      <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
    </View>
    <If when={opened()}>
      {(shown) => (
        <View accessibilityLabel="Agent panel" class="flex-1 border-l-(length:--hairline) border-border">
          <If when={subagentOf(shown().panel)}>{(panel) => <SubagentPanel host={host} workspace={shown().workspace} session={session()} panel={panel()} />}</If>
        </View>
      )}
    </If>
  </View>
));
