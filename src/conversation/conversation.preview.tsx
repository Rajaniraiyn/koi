// Main pane over a free host: prompts get a few paragraphs, `/wait` runs until stopped; buttons seed and switch sessions.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Workspace } from "../app/workspace";
import { requestComposerFocus } from "../lib/focus";
import { defineHarness, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import { openSession } from "../app/nav";
import { Toasts } from "../ui/toast";
import { chooseTarget } from "../sidebar/model";

const talk = defineHarness("talk", () => ({
  async promptTurn(options) {
    const { emit } = options;
    startTurn(options, "talk");
    const text = promptContent(options.prompt);
    const prompt = typeof text === "string" ? text : "";
    emit({ type: "text-start", id: "t" });
    if (prompt === "/wait") {
      emit({ type: "text-delta", id: "t", delta: "Working on it" });
      // Until the turn is stopped.
      const done = new Promise<void>((resolve) => options.abortSignal?.addEventListener("abort", () => resolve(), { once: true }));
      return { done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    }
    const paragraph = `A reply to ${prompt}, long enough to wrap over a few lines of the conversation so that a handful of turns fill more than a window.`;
    emit({ type: "text-delta", id: "t", delta: [paragraph, paragraph, paragraph].join("\n\n") });
    emit({ type: "text-end", id: "t" });
    finishTurn(emit, { unified: "stop", raw: "stop" });
    return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
  },
  state: () => ({}),
  close() {},
}), { models: async () => [{ id: "talk", label: "Talk" }] });

const host = previewHost({ name: "desk", harnesses: { "claude-code": { harness: talk }, codex: { harness: talk } } });
host.addWorkspace("/work");
chooseTarget({ host, path: "/work" });

const sessions = signal<{ long: string; short: string }>();
const idle = (id: string) =>
  new Promise<void>((resolve) => {
    const look = () => (host.sessions().find((session) => session.id === id)?.status === "ready" ? resolve() : setTimeout(look, 10));
    look();
  });
async function seed() {
  const long = await host.createSession("/work");
  for (let turn = 1; turn <= 16; turn++) {
    await host.send(long, `prompt ${turn}`);
    await idle(long);
  }
  const short = await host.createSession("/work");
  await host.send(short, "only prompt");
  await idle(short);
  sessions.set({ long, short });
}
const show = (which: "long" | "short") => {
  const seeded = sessions();
  if (seeded) openSession(host, seeded[which]);
};

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button accessibilityLabel="Seed" class="p-2" onPress={() => void seed()}>
        <Text>Seed</Text>
      </Button>
      <Button accessibilityLabel="Open long" class="p-2" onPress={() => show("long")}>
        <Text>Long</Text>
      </Button>
      <Button accessibilityLabel="Open short" class="p-2" onPress={() => show("short")}>
        <Text>Short</Text>
      </Button>
      <Button accessibilityLabel="New prompt" class="p-2" onPress={requestComposerFocus}>
        <Text>New</Text>
      </Button>
      <If when={sessions()}>
        <Text>Seeded</Text>
      </If>
    </View>
    <View class="flex-1">
      <Workspace />
    </View>
    <Toasts />
  </View>
));
