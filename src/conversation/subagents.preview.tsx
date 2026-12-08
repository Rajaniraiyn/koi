// Echo-harness conversation beside the subagent panel the session last asked to open.
import { previewHost } from "../preview";
import { mount, signal, Storage, View } from "nsh";
import { Conversation } from "./conversation";
import { panelsIn, requested } from "../panels";
import { SubagentPanel } from "../panels/subagent";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";

const desk = previewHost();
const history = await Storage.getItem("subagent-history");
const earlier: AgentMessage[] = [
  { id: "earlier", role: "user", parts: [{ type: "text", text: "Check an earlier file" }] },
  {
    id: "earlier-reply",
    role: "assistant",
    parts: [
      { type: "tool-spawnAgent", toolCallId: "earlier-agent", state: "output-available", input: { prompt: "Check the archived file", model: null, reasoningEffort: null }, output: { status: "completed", receiverThreadIds: [] } },
      { type: "data-subagent", id: "earlier-agent", data: { status: "done", startedAt: 0, endedAt: 1000, description: "Archive reviewer", prompt: "Check the archived file", result: "The archived file is valid." } },
    ],
  },
];
const recent: AgentMessage[] = [{ id: "recent", role: "user", parts: [{ type: "text", text: "Recent message" }] }];
const host: Host = history ? {
  ...desk,
  chat: () => ({ messages: recent, status: "ready", error: undefined }),
  historyBefore: () => 2,
  async history() { return { messages: earlier }; },
} : desk;
const session = signal<string>();
host.createSession("/work").then(session.set);
const subagent = () => {
  const shown = requested();
  const panel = shown && panelsIn(shown.host, shown.workspace).panels[shown.key];
  return shown && panel?.kind === "subagent" ? { workspace: shown.workspace, panel } : undefined;
};
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="flex-1"><If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If></View>
    <If when={subagent()}>
      {(shown) => (
        <View accessibilityLabel="Subagent panel" class="w-96 border-l-(length:--hairline) border-border">
          <SubagentPanel host={host} workspace={shown().workspace} session={session()} panel={shown().panel} />
        </View>
      )}
    </If>
  </View>
));
