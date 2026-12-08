import { batch, mount, signal, Storage, Text, View } from "nsh";
import { Button } from "../ui/button";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import type { HistoryPage } from "../host/session-store";
import { previewHost } from "../preview";
import { Conversation } from "./conversation";
import { SessionUsageDialog } from "./usage";

const desk = previewHost();
const session = signal<string>();
const prompt = (id: string, text: string): AgentMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const middle = prompt("middle", "Middle prompt");
const recent = signal([prompt("recent", "Recent prompt"), middle]);
const before = signal<number | undefined>(1);
const showUsage = signal(false);
const usageReads = signal(0);
const holdReads = signal(false);
const pageReads = signal(0);
const promptReads = signal(0);
const idle = (await Storage.getItem("history")) === "never";
const failing = signal((await Storage.getItem("history")) === "fail");
const host: Host = {
  ...desk,
  chat: () => ({ messages: recent(), status: "ready", error: undefined }),
  historyBefore: before,
  async history() {
    pageReads.update((reads) => reads + 1);
    // One that never comes: the window stays as it is, for the prompt index's tests.
    if (idle) return new Promise<HistoryPage>(() => {});
    if (failing()) throw new Error("The host did not answer");
    return { messages: [prompt("earlier", "Earlier prompt")] };
  },
  async prompts() {
    promptReads.update((reads) => reads + 1);
    return { rows: [{ id: "earlier", ordinal: 0, preview: "Earlier prompt" }] };
  },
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
  <Button label="Fail history reads" onPress={() => failing.set(true)} />
  <Button label="Allow history reads" onPress={() => failing.set(false)} />
  <Text>{`History reads ${pageReads()}, prompt reads ${promptReads()}`}</Text>
  <Text>{`Usage requests ${usageReads()}`}</Text>
  <Button label="Open usage" onPress={() => showUsage.set(true)} />
  <If when={session()}>{(id) => <>
    <Conversation host={host} id={id()} />
    <If when={showUsage()}><SessionUsageDialog host={host} session={id()} onClose={() => showUsage.set(false)} /></If>
  </>}</If>
</View>);
