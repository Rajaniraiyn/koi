// A very long session over a fake host (never a real agent): `syntheticSession`'s messages, kept as a store the host pages
// through as the real one does (the last `live` messages are the chat's, older ones come by `history(session, before)`).
// Storage: `session` is "total,live,delay,keep": messages in the store, messages the chat holds (0: all of them), ms a
// page read takes, and the most messages the window holds. Buttons drive the actions a budget or a windowing test measures; "Report" stores `probe`:
// `reads` (reads of any message's parts since "Reset", the projections' work), `distinct` (messages read), `ms` (the
// last stream chunk's and old-call edit's own time), `fetched` (the cursors read, in order), `held` (messages held by
// the host's pages this view has been given: what a view must let go).
import { mount, signal, Storage, Text, View } from "nsh";
import { Button } from "../ui/button";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { setDraft } from "../composer/drafts";
import { previewHost } from "../preview";
import { Conversation } from "./conversation";
import { syntheticSession, turnMessages } from "./synthetic";

const [total = 3000, liveCount = 0, delay = 0, keep] = ((await Storage.getItem("session")) ?? "").split(",").filter(Boolean).map(Number);
const pageSize = 48;
const store = syntheticSession(total);
const first = liveCount > 0 ? Math.max(0, store.length - liveCount) : 0;

const reads = new Map<string, number>();
/** `message` whose parts are counted as they are read. */
const counted = (message: AgentMessage): AgentMessage => {
  const { parts } = message;
  return {
    ...message,
    get parts() {
      reads.set(message.id, (reads.get(message.id) ?? 0) + 1);
      return parts;
    },
  };
};
const probe = { ms: { stream: [] as number[], edit: [] as number[], append: [] as number[], type: [] as number[] }, fetched: [] as number[] };
const report = () => {
  let all = 0;
  for (const count of reads.values()) all += count;
  void Storage.setItem("probe", JSON.stringify({ reads: all, distinct: reads.size, ...probe }));
};
const timed = (kind: keyof typeof probe.ms, run: () => void) => {
  const started = performance.now();
  run();
  probe.ms[kind].push(performance.now() - started);
  report();
};

const desk = previewHost();
const live = signal<AgentMessage[]>(store.slice(first).map(counted));
const before = signal<number | undefined>(first > 0 ? first : undefined);
const status = signal<"ready" | "streaming">("ready");
const offline = signal(false);
const chunks = signal(0);

const host: Host = {
  ...desk,
  chat: () => ({ messages: live(), status: status(), error: undefined }),
  historyBefore: before,
  async history(_id, cursor = first) {
    probe.fetched.push(cursor);
    report();
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (offline()) throw new Error("The host is offline");
    const start = Math.max(0, cursor - pageSize);
    return { messages: store.slice(start, cursor).map(counted), before: start > 0 ? start : undefined };
  },
};
const session = signal<string>();
void desk.createSession("/work").then(session.set);

function streamChunk() {
  chunks.update((n) => n + 1);
  timed("stream", () => {
    status.set("streaming");
    live.update((all) => {
      const last = all.at(-1);
      if (!last) return all;
      const parts = last.parts.map((part) => (part.type === "text" ? { ...part, text: `${part.text} chunk${chunks()}`, state: "streaming" as const } : part));
      return [...all.slice(0, -1), counted({ ...last, parts })];
    });
  });
}

/** An old call's state changes, as a late result would: the message holding the middle call is replaced. */
function editOld() {
  timed("edit", () =>
    live.update((all) => {
      const at = Math.floor(all.length / 2);
      const old = all[at];
      return all.with(at, counted({ ...old, parts: old.parts.map((part) => (part.type === "tool-bash" ? { ...part, input: { command: "echo changed" } } : part)) }));
    }),
  );
}

/** Forty keystrokes as the composer's `onDraft` gets them: the time each takes to reach every view, until the next task. */
async function type() {
  const id = session();
  if (!id) return;
  const started = performance.now();
  for (let at = 1; at <= 40; at++) {
    setDraft(host, id, "x".repeat(at));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  probe.ms.type.push((performance.now() - started) / 40);
  setDraft(host, id, "");
  report();
}

function append() {
  timed("append", () => live.update((all) => [...all, ...turnMessages(10_000 + all.length).map(counted)]));
}

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row flex-wrap">
      <Button label="Reset" onPress={() => (reads.clear(), (probe.fetched.length = 0), report())} />
      <Button label="Report" onPress={report} />
      <Button label="Stream chunk" onPress={streamChunk} />
      <Button label="Edit old call" onPress={editOld} />
      <Button label="Append turn" onPress={append} />
      <Button label="Type forty" onPress={() => void type()} />
      <Button label="Go offline" onPress={() => offline.set(true)} />
      <Button label="Go online" onPress={() => offline.set(false)} />
      <Text>{`Offline ${offline()}`}</Text>
    </View>
    <If when={session()}>{(id) => <Conversation host={host} id={id()} keep={keep} />}</If>
  </View>
));
