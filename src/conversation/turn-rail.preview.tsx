// The prompt tracker, two ways. Storage `rail`:
// - unset: a long session over a fake host (never a real agent), 600 prompts of which the chat holds the last twenty and
//   the store the rest, paged as the real one is (`history(session, before)`), with the store's prompt index
//   (`promptIndex`) listing every prompt. Under a pointer it has the rail of ticks, under a finger (a phone's platform) the scrubber.
//   Storage `session` is "prompts,live prompts,delay in ms". The fake host stores `probe`: `index` (reads of the index),
//   `fetched` (the history cursors read, in order).
// - `panes`: the rail alone beside stand-in conversations, a few prompts in a tall pane, many in a short one, and the
//   scrubber over 600 (a finger's form can only be driven headless, so a real window's screenshot takes it here).
// - `scrubber`: that scrubber alone, filling a phone-sized window.
import "../app/theme";
import { mount, signal, Storage, Text, View } from "nsh";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { previewHost } from "../preview";
import { Button } from "../ui/button";
import { Conversation } from "./conversation";
import { revealMessage, searchHitKey, setSearchHits } from "./reveal";
import { type RailEntry } from "./prompt-index";
import { TurnRail } from "./turn-rail";
import { TurnScrubber } from "./turn-scrubber";

const prompts = ["Fix the failing build on main", "Why does the sidebar flicker when it opens?\nIt only happens on Linux.", "Add a test for the composer's history", "Rename koi-host to host everywhere"];
const entriesOf = (name: string, count: number): RailEntry[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${name} ${index}`, text: () => (count > 10 ? `Prompt ${index + 1}: ${prompts[index % prompts.length]}` : prompts[index]), time: Date.now() - (count - index) * 3_600_000 }));

function Pane(props: { name: string; entries: RailEntry[]; class: string; scrubber?: boolean }) {
  const current = signal(props.entries.length - 1);
  return (
    <View testID={`pane ${props.name}`} class={`flex-row rounded-(--radius-pane) border-(length:--hairline) border-border bg-card ${props.class}`}>
      <If when={!props.scrubber}>
        <TurnRail entries={props.entries} current={current()} span={{ first: Math.max(0, current() - 1), last: current() }} onJump={current.set} />
      </If>
      <View class="flex-1 justify-center p-3">
        <Text class="text-sm text-foreground">{`${props.name}: turn ${current() + 1} of ${props.entries.length}`}</Text>
      </View>
      <If when={props.scrubber}>
        <TurnScrubber entries={props.entries} current={current()} onJump={current.set} />
      </If>
    </View>
  );
}

const [total = 600, liveCount = 20, delay = 0] = ((await Storage.getItem("session")) ?? "").split(",").filter(Boolean).map(Number);
const pageSize = 48;
const topics = ["the failing build", "the sidebar flicker", "the composer's history", "the store's migration", "the scroll position", "the phone layout", "the update check", "the theme tokens", "the sync backoff", "the diff view"];
const verbs = ["Fix", "Explain", "Rewrite", "Add a test for", "Profile", "Rename", "Review", "Document"];
const started = Date.UTC(2026, 10, 1);
/** Two messages per prompt: its words, and a short reply. Prompt `n` is message `2n`. */
const store: AgentMessage[] = Array.from({ length: total }, (_, n) => [
  {
    id: `p${n}`,
    role: "user" as const,
    parts: [{ type: "text" as const, text: `${verbs[n % verbs.length]} ${topics[(n * 7) % topics.length]} (${n + 1})${n % 5 === 0 ? "\nIt only happens when the window is narrow, and only after the second launch." : ""}` }],
    metadata: { createdAt: started + n * 3_600_000 },
  },
  { id: `a${n}`, role: "assistant" as const, parts: [{ type: "text" as const, text: `Done with prompt ${n + 1}.`, state: "done" as const }] },
]).flat();
const first = Math.max(0, store.length - liveCount * 2);
const probe = { index: 0, fetched: [] as number[] };
const report = () => void Storage.setItem("probe", JSON.stringify(probe));

const desk = previewHost();
const host: Host = {
  ...desk,
  chat: () => ({ messages: store.slice(first), status: "ready", error: undefined }),
  historyBefore: () => (first > 0 ? first : undefined),
  async history(_id, cursor = first) {
    probe.fetched.push(cursor);
    report();
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const start = Math.max(0, cursor - pageSize);
    return { messages: store.slice(start, cursor), before: start > 0 ? start : undefined };
  },
  async promptIndex() {
    probe.index++;
    report();
    return store.flatMap(({ id, role, parts, metadata }, ordinal) =>
      role === "user" ? [{ ordinal, id, preview: parts.map((part) => (part.type === "text" ? part.text : "")).join("").replace(/\s+/g, " ").trim(), created: metadata?.createdAt }] : [],
    );
  },
};
const session = signal<string>();
void desk.createSession("/work").then(session.set);

const form = await Storage.getItem("rail");
/** Storage `pane`: the conversation's width in points, to see the rail where the room beside the thread holds it and where it does not. */
/** Storage `find: "on"`: buttons that ask the conversation to land on prompt 300's message as the palette's hit does (`Find in palette`)
 * and as the sidebar's search leaves it for a session about to be shown (`Open from search`, which shows the session anew). */
const finding = (await Storage.getItem("find")) === "on";
/** Prompt 300 is message 598: two messages per prompt. */
const hit = 2 * 299;
const paneWidth = Number(await Storage.getItem("pane")) || undefined;

mount(() =>
  form === "scrubber" ? (
    <View class="flex-1 bg-background">
      <Pane name="Phone" entries={entriesOf("phone", 600)} class="flex-1" scrubber />
    </View>
  ) : form === "panes" ? (
    <View class="flex-1 flex-row gap-4 bg-background p-4">
      <Pane name="Few" entries={entriesOf("few", 4)} class="h-96 flex-1" />
      <Pane name="Many" entries={entriesOf("many", 60)} class="h-40 flex-1" />
      <Pane name="Scrubbed" entries={entriesOf("scrubbed", 600)} class="h-96 flex-1" scrubber />
    </View>
  ) : (
    <View class="flex-1 bg-background">
      <If when={finding}>
        <View class="flex-row">
          <Button label="Find in palette" onPress={() => session() && revealMessage(host, session() ?? "", hit)} />
          <Button
            label="Open from search"
            onPress={() => {
              const id = session();
              if (!id) return;
              setSearchHits(new Map([[searchHitKey(host, id), hit]]));
              session.set(undefined);
              setTimeout(() => session.set(id), 50);
            }}
          />
        </View>
      </If>
      <View style={{ width: paneWidth }} class="flex-1">
        <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
      </View>
    </View>
  ),
);
