import { batch, mount, signal, Text, View } from "nsh";
import { Button } from "../ui/button";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { previewHost } from "../preview";
import { Conversation } from "./conversation";
import { SessionUsageDialog } from "./usage";

const desk = previewHost();
const session = signal<string>();
const prompt = (id: string, text: string): AgentMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const middle = prompt("middle", "Middle prompt");
const recent = signal([prompt("recent", "Recent prompt"), middle]);
const before = signal(1);
const showUsage = signal(false);
const usageReads = signal(0);
const host: Host = {
  ...desk,
  chat: () => ({ messages: recent(), status: "ready", error: undefined }),
  historyBefore: before,
  history: async () => ({ messages: [prompt("earlier", "Earlier prompt")] }),
  prompts: async () => ({ rows: [{ id: "earlier", ordinal: 0, preview: "Earlier prompt" }] }),
  prompt: async (_session, id) => id === "earlier" ? "Recovered from the prompt index" : undefined,
  async usage() {
    usageReads.update((reads) => reads + 1);
    const total = { messages: 1, totalTokens: 12400, cacheReadTokens: 2000 };
    return { total, models: [{ model: "echo", ...total }], modelsTruncated: false };
  },
};
void desk.createSession("/work").then(session.set);

mount(() => <View class="flex-1 bg-background">
  <Button label="Advance recent window" onPress={() => batch(() => {
    recent.set([middle, prompt("newest", "Newest prompt")]);
    before.set(2);
  })} />
  <Text>{`Usage requests ${usageReads()}`}</Text>
  <Button label="Open usage" onPress={() => showUsage.set(true)} />
  <If when={session()}>{(id) => <>
    <Conversation host={host} id={id()} />
    <If when={showUsage()}><SessionUsageDialog host={host} session={id()} onClose={() => showUsage.set(false)} /></If>
  </>}</If>
</View>);
