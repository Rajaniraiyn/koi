// Test app for `chunk-budget.test.tsx`: one stored session of heavy turns (storage `turns`, `agents` per turn in chains of
// `depth`, `tools` calls, `pending` asks in the last) behind a real conversation, over a machine whose agent streams one
// piece of a reply per press of "Chunk". "Start" opens a turn after them; "Idle" is a press that changes nothing, the baseline.
import { SessionStore } from "koi-store";
import { mount, signal, Storage, Text, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { steppedHarness } from "../harness/stepped";
import { createHost } from "../host";
import { seedHeavySession } from "../host/long-sessions";
import { sessionStore } from "../host/session-store";
import { setPromptTracker } from "../theme/preferences";
import { Button } from "../ui/button";
import { Conversation } from "./conversation";
import { foldWork } from "./fold";
import { turnWork } from "./turns";

const read = async (name: string, fallback: number) => Number((await Storage.getItem(name)) ?? fallback);
// Storage `tracker: "off"` leaves the prompt tracker out: its ticks are bounded by the rail's height, not the session, and a test of the
// turns' own cost leaves them aside.
if ((await Storage.getItem("tracker")) === "off") setPromptTracker(false);
const store = sessionStore("chunk-budget", SessionStore.inMemory());
await seedHeavySession(store, ["a"], await read("turns", 30), {
  agents: await read("agents", 3), depth: await read("depth", 3), tools: await read("tools", 15), pending: await read("pending", 0),
});
const { harness, chunk, finish } = steppedHarness();
const host = createHost("chunk-budget", "chunk-budget", { ...echoHarnesses, "claude-code": { harness } }, undefined, store);
await host.ready;

/** The grouping's own work so far, as "grouped <messages read> <turns stepped> <replies folded>": a test reads its change over a chunk. */
const grouping = signal("");
const tally = () => grouping.set(`grouped ${turnWork.messages} ${turnWork.turns} ${foldWork.messages}`);

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button label="Start" onPress={() => void host.send("a", "stream")} />
      <Button label="Chunk" onPress={chunk} />
      <Button label="Finish" onPress={finish} />
      <Button label="Idle" onPress={() => {}} />
      <Button label="Read" onPress={tally} />
      <Text>{grouping()}</Text>
    </View>
    <Conversation host={host} id="a" />
  </View>
));
