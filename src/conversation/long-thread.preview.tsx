// A long session for budget and stability tests: a history of turns made from real flood replies, more of them paged in
// at the top ("Older", or all of them over two seconds with "Page later"), and a long reply streaming through the real
// chat pipeline at the bottom ("Stream").
// Storage: `thread` is "history,older,marked,tools": turns shown first, turns paged in 10 at a time, which history
// turn (from the end; 0: none) is the only one with tool calls, and 1 to give every turn its tool calls. `flood` is the
// streamed reply ("words,pace,every,fileLines", as `stream.preview.tsx`). "Report" stores the ten largest timer
// delays since "Reset". `reads` counts, by turn, the reads of each turn's reply.
import { previewHost } from "../preview";
import { computed, mount, signal, Storage, Text, View } from "nsh";
import { Button } from "nsh/base";
import { flood } from "../harness/echo";
import type { Host } from "../host";
import type { ChatView } from "../host/chat-state";
import type { AgentMessage } from "../host/messages";
import { Conversation } from "./conversation";

const numbers = async (key: string) => (await Storage.getItem(key))?.split(",").map(Number) ?? [];
const [historyTurns = 40, olderTurns = 40, marked = 0, everyTool = 0] = await numbers("thread");
const [words = 3000, pace = 10, every = 150, fileLines = 400] = await numbers("flood");
const page = 10;

const beat = 10;
const sampleLimit = 10;
const delays: number[] = [];
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const delay = now - last - beat;
  last = now;
  if (delays.length < sampleLimit || delay > delays[sampleLimit - 1]) {
    delays.push(delay);
    delays.sort((a, b) => b - a);
    if (delays.length > sampleLimit) delays.pop();
  }
}, beat);
function reset() {
  delays.length = 0;
  last = performance.now();
}
const report = () => void Storage.setItem("delays", JSON.stringify(delays));
// How many times each turn's reply was read, kept in storage: only its row folds it, so a count that grows is a row
// drawn again.
const reads: Record<string, number> = {};
let saving = false;
function read(turn: number) {
  reads[turn] = (reads[turn] ?? 0) + 1;
  if (saving) return;
  saving = true;
  queueMicrotask(() => {
    saving = false;
    void Storage.setItem("reads", JSON.stringify(reads));
  });
}

/** One finished turn of a flood reply (its user message and reply), through the real pipeline. */
async function templateTurn(script: ReturnType<typeof flood>) {
  const host = previewHost({ name: "template", harnesses: { "claude-code": { harness: script }, codex: { harness: script } } });
  const id = await host.createSession("/work");
  await host.send(id, "template");
  await new Promise<void>((resolve) => {
    const look = () => (host.chat(id).status === "ready" ? resolve() : setTimeout(look, 5));
    look();
  });
  return host.chat(id).messages;
}
const [plain, withTools] = await Promise.all([templateTurn(flood(90, 0, 1000, 0)), templateTurn(flood(240, 0, 40, 80))]);

/** Turn `n`'s messages: the template's, under ids and call ids of its own, prompted "prompt n"; reads of its reply count. */
const turnAt = (n: number, template: AgentMessage[]): AgentMessage[] =>
  template.map((message) => {
    const parts = message.parts.map((part) => {
      if (message.role === "user" && part.type === "text") return { ...part, text: `prompt ${n}` };
      return "toolCallId" in part ? { ...part, toolCallId: `${part.toolCallId}:${n}` } : part;
    });
    const id = `${message.id}:${n}`;
    if (message.role === "user") return { ...message, id, parts };
    return {
      ...message,
      id,
      get parts() {
        read(n);
        return parts;
      },
    };
  });
/** Turns `from` to `to` (exclusive), numbered from the oldest; history turn `marked` from the end carries the tools. */
const turnsBetween = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, at) => from + at).flatMap((n) => turnAt(n, everyTool || n === olderTurns + historyTurns - marked ? withTools : plain));

const host = previewHost({ harnesses: { "claude-code": { harness: flood(words, pace, every, fileLines) }, codex: { harness: flood(words, pace, every, fileLines) } } });
const session = await host.createSession("/work");
const older = signal(turnsBetween(olderTurns, olderTurns + historyTurns));
const paged = signal(0);
// The session's chat as the conversation reads it: older turns in front of what the real chat holds.
const messages = computed(() => [...older(), ...host.chat(session).messages]);
const chat: ChatView = {
  get messages() {
    return messages();
  },
  get status() {
    return host.chat(session).status;
  },
  get error() {
    return host.chat(session).error;
  },
};
const shown: Host = { ...host, chat: (id) => (id === session ? chat : host.chat(id)) };
const opened = signal(false);

function olderPage() {
  const to = olderTurns - paged() * page;
  const from = Math.max(0, to - page);
  if (to <= 0) return;
  older.set([...turnsBetween(from, to), ...older()]);
  paged.set(paged() + 1);
}

/** Every older page, the first in a second and the rest 300 ms apart: they come in while a test's pointer rests elsewhere. */
function pageLater() {
  for (let at = 0; at * page < olderTurns; at++) setTimeout(olderPage, 1000 + at * 300);
}

function open() {
  const started = Date.now();
  opened.set(true);
  void Storage.setItem("opened", String(Date.now() - started));
}

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button accessibilityLabel="Open" class="p-2" onPress={open}>
        <Text>Open</Text>
      </Button>
      <Button accessibilityLabel="Stream" class="p-2" onPress={() => void host.send(session, "flood")}>
        <Text>Stream</Text>
      </Button>
      <Button accessibilityLabel="Older" class="p-2" onPress={olderPage}>
        <Text>Older</Text>
      </Button>
      <Button accessibilityLabel="Page later" class="p-2" onPress={pageLater}>
        <Text>Page later</Text>
      </Button>
      <Button accessibilityLabel="Reset" class="p-2" onPress={reset}>
        <Text>Reset</Text>
      </Button>
      <Button accessibilityLabel="Report" class="p-2" onPress={report}>
        <Text>Report</Text>
      </Button>
      <Text>{`Paged ${paged()}`}</Text>
    </View>
    <If when={opened()}>
      <Conversation host={shown} id={session} />
    </If>
  </View>
));
