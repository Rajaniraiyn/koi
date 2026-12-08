import { batch, mount, signal, Text, View } from "nsh";
import { Button } from "../ui/button";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import type { HistoryPage, PromptPage } from "../host/session-store";
import { deferred } from "../lib/deferred";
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
const holdReads = signal(false);
const pageReads = signal(0);
const promptReads = signal(0);
const stalePage = deferred();
const freshPage = deferred<HistoryPage>();
const stalePrompts = deferred();
const freshPrompts = deferred<PromptPage>();
const host: Host = {
  ...desk,
  chat: () => ({ messages: recent(), status: "ready", error: undefined }),
  historyBefore: before,
  async history(_id, cursor) {
    if (!holdReads()) return { messages: [prompt("earlier", "Earlier prompt")] };
    pageReads.update((reads) => reads + 1);
    if (cursor !== 1) return freshPage.promise;
    await stalePage.promise;
    throw new Error("Obsolete history failed");
  },
  async prompts(_id, cursor) {
    if (!holdReads()) return { rows: [{ id: "earlier", ordinal: 0, preview: "Earlier prompt" }] };
    promptReads.update((reads) => reads + 1);
    if (cursor !== 1) return freshPrompts.promise;
    await stalePrompts.promise;
    throw new Error("Obsolete prompt index failed");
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
  <Button label="Hold history reads" onPress={() => holdReads.set(true)} />
  <If when={holdReads()}>
    <Button label="Replace recent window" onPress={() => batch(() => {
      recent.set([prompt("newest", "Newest prompt")]);
      before.set(3);
    })} />
    <Button label="Reject stale reads" onPress={() => {
      stalePage.resolve();
      stalePrompts.resolve();
    }} />
    <Button label="Resolve current reads" onPress={() => {
      freshPage.resolve({ messages: [prompt("earlier", "Earlier prompt")] });
      freshPrompts.resolve({ rows: [{ id: "earlier", ordinal: 0, preview: "Earlier prompt" }] });
    }} />
    <Text>{`History reads ${pageReads()}, prompt reads ${promptReads()}`}</Text>
  </If>
  <Text>{`Usage requests ${usageReads()}`}</Text>
  <Button label="Open usage" onPress={() => showUsage.set(true)} />
  <If when={session()}>{(id) => <>
    <Conversation host={host} id={id()} />
    <If when={showUsage()}><SessionUsageDialog host={host} session={id()} onClose={() => showUsage.set(false)} /></If>
  </>}</If>
</View>);
