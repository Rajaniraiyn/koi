// What a chat's views read about its replies is kept as they change (`chat-index.ts`): a streamed chunk replaces one reply,
// and what it costs is that reply's, whatever the session holds, the same answer as an index built from the whole list,
// waking only the readers of what moved. Budgets in replies read, not time: the count does not vary with the machine.
import { computed } from "nsh";
import { expect, test } from "nsh/test";
import type { ChatTransport } from "ai";
import { agent, reply, user, words } from "../conversation/synthetic";
import { Chat } from "./chat-state";
import { heavySession } from "./long-sessions";
import { type AgentMessage, type AgentPart, RunIndex } from "./messages";
import { pendingIn } from "./needs";

const transport: ChatTransport<AgentMessage> = { sendMessages: async () => { throw new Error("no agent"); }, reconnectToStream: async () => null };
/** A chat that publishes at once, and lets a test append as the SDK does. */
class TestChat extends Chat {
  append(message: AgentMessage) {
    this.state.pushMessage(message);
  }
}
const chatOf = (messages: AgentMessage[]) => {
  const chat = new TestChat("c", transport, () => {}, 0);
  chat.restore(messages);
  return chat;
};

const shape = (index: RunIndex) => ({
  ids: index.ids,
  top: index.top,
  kids: Object.fromEntries(index.ids.map((id) => [id, index.kids(id)])),
  runs: index.ids.map((id) => [id, index.get(id)?.info?.status, index.get(id)?.steps.length]),
  delegated: index.delegated("remote-1"),
});

/** The reply's text grown by one word: what a chunk does to the last reply. */
const grown = (message: AgentMessage, word: string): AgentMessage => {
  const at = message.parts.findLastIndex((part) => part.type === "text");
  return { ...message, parts: message.parts.map((part, index) => (index === at && part.type === "text" ? { ...part, text: `${part.text} ${word}`, state: "streaming" as const } : part)) };
};

test("an index that goes on from change to change says what one built from the whole list does", () => {
  const record = (id: string, parentRunId?: string, extra: object = {}): AgentPart => ({ type: "data-subagent", id, data: { status: "running", startedAt: 1, ...(parentRunId ? { parentRunId } : {}), ...extra } } as AgentPart);
  const lists: AgentMessage[][] = [];
  const first = [user("u1", "go"), reply("a1", ...agent("r1", "One"), words(1))];
  lists.push(first);
  // A reply grows: a run that names a parent later, a new run, a delegated run on another machine.
  const second = [first[0], reply("a1", ...agent("r1", "One"), ...agent("r2", "Two"), record("r2", "r1"), words(1))];
  lists.push(second);
  const third = [...second, user("u2", "more"), reply("a2", ...agent("r3", "Three"), record("r3", undefined, { origin: "delegated", remote: { hostId: "h", sessionId: "remote-1", machineName: "m", os: "linux" } }))];
  lists.push(third);
  // A record arrives for a run that stood at the top: it moves under its parent.
  const fourth = [...third.slice(0, 3), third[3], reply("a2", ...agent("r3", "Three"), record("r3", "r2"))].slice(0, 4);
  fourth[3] = reply("a2", ...agent("r3", "Three"), record("r3", "r2", { origin: "delegated", remote: { hostId: "h", sessionId: "remote-1", machineName: "m", os: "linux" } }));
  lists.push(fourth);
  // The reply that held a run goes: the run goes with it.
  const fifth = [...fourth.slice(0, 2), fourth[2], reply("a2", words(2))];
  lists.push(fifth);

  const live = new RunIndex(lists[0]);
  for (let step = 1; step < lists.length; step++) {
    const before = lists[step - 1];
    const next = lists[step];
    const changed = next.flatMap((message, at) => (message === before[at] ? [] : [at]));
    expect(live.advance(next, changed)).toBe(true);
    expect(shape(live)).toEqual(shape(new RunIndex(next)));
    for (const message of next) expect(live.holds(message)).toBe(true);
  }
});

test("an index says when it cannot go on, as when a reply goes or a run appears among those already here", () => {
  const a = reply("a", ...agent("r1", "One"));
  const b = reply("b", ...agent("r2", "Two"));
  const index = new RunIndex([a, b]);
  expect(index.advance([a], [])).toBe(false);
  const again = new RunIndex([a, b]);
  // A run that first appears in an older reply than one already here would stand among them.
  expect(again.advance([reply("a", ...agent("r1", "One"), ...agent("r0", "Zero")), b], [0])).toBe(false);
});

for (const turns of [30, 300]) {
  test(`a chunk reads the changed reply alone, at ${turns} turns of 12 agents and pending asks`, () => {
    const messages = heavySession(turns, { agents: 12, depth: 4, pending: 3 });
    const chat = chatOf(messages);
    const index = chat.index;
    // Everything a view reads: a run, the tree, the queue, the prompts, the last reply.
    expect(index.runs.get(`h${turns - 1}r0`)).toBeDefined();
    expect(index.pending().length).toBe(6);
    expect(index.users().length).toBe(turns);
    const built = index.work;
    expect(built.runs).toBe(messages.length);

    let last = chat.messages.at(-1) as AgentMessage;
    for (let chunk = 0; chunk < 5; chunk++) {
      last = grown(last, `word${chunk}`);
      chat.replace(last);
    }
    // Five chunks, five replies read by each index, however many turns and runs there are.
    expect(index.work.runs - built.runs).toBe(5);
    expect(index.work.needs - built.needs).toBe(5);
    expect(index.pending().length).toBe(6);
    expect(index.pending()).toEqual(pendingIn(chat.messages));
  });
}

test("a chunk wakes the readers of the reply's own runs, and no others", () => {
  const messages = heavySession(30, { agents: 6, depth: 3 });
  const chat = chatOf(messages);
  const { runs } = chat.index;
  const wakes: Record<string, number> = { old: 0, own: 0, prompts: 0, last: 0 };
  const last = messages.length - 1;
  const lastRun = `h29r1`;
  const own = computed(() => (wakes.own++, runs.get(lastRun)));
  const old = computed(() => (wakes.old++, runs.get("h3r1")));
  const users = computed(() => (wakes.prompts++, chat.index.users().length));
  const tail = computed(() => (wakes.last++, chat.index.last()));
  own(); old(); users(); tail();
  Object.keys(wakes).forEach((key) => (wakes[key] = 0));

  // A chunk of text: the reply's runs did not change.
  chat.replace(grown(messages[last], "more"));
  own(); old(); users(); tail();
  expect(wakes).toEqual({ old: 0, own: 0, prompts: 0, last: 0 });

  // A run's record changes: its readers wake, and the others do not.
  const edited = messages[last];
  const record = edited.parts.findIndex((part) => part.type === "data-subagent" && part.id === lastRun);
  const part = edited.parts[record] as Extract<AgentPart, { type: "data-subagent" }>;
  chat.replace({ ...edited, parts: edited.parts.map((each, at) => (at === record ? { ...part, data: { ...part.data, status: "running" as const, summary: "still going" } } : each)) });
  own(); old(); users(); tail();
  expect(wakes).toEqual({ old: 0, own: 1, prompts: 0, last: 0 });

  // A new prompt and its reply: the prompts and the last reply's id change.
  chat.append(user("new", "again"));
  chat.append(reply("new-a", words(99)));
  own(); old(); users(); tail();
  expect(wakes).toEqual({ old: 0, own: 1, prompts: 1, last: 2 });
});

test("measure: a chunk's index work at 300 turns, kept up against built again from the list", () => {
  const messages = heavySession(300, { agents: 3, depth: 3, pending: 3 });
  const chat = chatOf(messages);
  chat.index.runs.get("h299r0");
  chat.index.pending();
  const time = (run: () => void, times = 200) => {
    const start = performance.now();
    for (let n = 0; n < times; n++) run();
    return (performance.now() - start) / times;
  };
  // What each chunk cost before: a list of the same replies (all cached per reply), indexed and scanned anew.
  let rebuilt = [...chat.messages];
  const again = time(() => { rebuilt = [...rebuilt]; new RunIndex(rebuilt); pendingIn(rebuilt); });
  let last = chat.messages.at(-1) as AgentMessage;
  const kept = time(() => { last = grown(last, "w"); chat.replace(last); chat.index.runs.get("h299r0"); chat.index.pending(); });
  console.log(`index ms per chunk at 300 turns: built again ${again.toFixed(3)}, kept up ${kept.toFixed(3)}`);
  expect(kept).toBeLessThan(again);
});
