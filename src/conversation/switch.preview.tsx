// Big stored sessions behind a real conversation, switched as the workspace does (one conversation whose id is data, `If`'s
// accessor): "Open a" to "Open c", "Open d" (a short session with nothing pending, in a busy run), and "Close". Storage `turns`
// is the exchanges per session (2000 by default). "Leases" says which chats are held (`leases a:1 b:0 ...`).
import { SessionStore } from "koi-store";
import { effect, mount, signal, Storage, Text, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { seedBusy, seedHeavy } from "../host/long-sessions";
import { sessionStore } from "../host/session-store";
import { createHost } from "../host";
import { Conversation } from "./conversation";

const ids = ["a", "b", "c"];
const shortId = "d";
const turns = Number((await Storage.getItem("turns")) ?? 2000);
const store = sessionStore("switch-preview", SessionStore.inMemory());
if ((await Storage.getItem("kind")) === "busy") await seedBusy(store, ids, turns);
else await seedHeavy(store, ids, turns);
await seedHeavy(store, [shortId], 3);
const delay = Number((await Storage.getItem("delay")) ?? 0);
const slow = delay ? { ...store, page: async (id: string, before?: number) => (await new Promise((resolve) => setTimeout(resolve, delay)), store.page(id, before)) } : store;
const host = createHost("switch-preview", "switch-preview", echoHarnesses, undefined, slow);
await host.ready;
// Storage `pending`: a live session with a tool call waiting for approval (stored sessions settle their asks as failed), "Open pending".
let pendingId: string | undefined;
if ((await Storage.getItem("pending")) === "1") {
  pendingId = await host.createSession("/work");
  // The echo harness answers any prompt with a bash call that waits for approval.
  await host.send(pendingId, "run the checks");
  const chat = host.chat(pendingId);
  while (!chat.messages.some((message) => message.parts.some((part) => "state" in part && part.state === "approval-requested"))) await new Promise((resolve) => setTimeout(resolve, 5));
}
const shown = signal<string>();
// The chats held through `retainChat`, by session: a conversation holds the chat of the session it shows, and no other.
const held = new Map<string, number>();
const retain = host.retainChat?.bind(host);
if (retain) {
  host.retainChat = (id) => {
    held.set(id, (held.get(id) ?? 0) + 1);
    const release = retain(id);
    return () => {
      held.set(id, (held.get(id) ?? 1) - 1);
      release();
    };
  };
}
const leases = signal("");
const marks: Record<string, number> = {};
let pressed = 0;
const press = (id: string | undefined) => { pressed = performance.now(); shown.set(id); };
effect(() => {
  const id = shown();
  if (!id) return;
  const messages = host.chat(id).messages;
  if (messages.length) untracked(() => { marks.loaded = performance.now() - pressed; void Storage.setItem("marks", JSON.stringify(marks)); });
});

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Each of={[...ids, shortId]}>
        {(id) => (
          <Button accessibilityLabel={`Open ${id()}`} class="p-2" onPress={() => press(id())}>
            <Text>{`Open ${id()}`}</Text>
          </Button>
        )}
      </Each>
      <If when={pendingId}>{(id) => (
        <Button accessibilityLabel="Open pending" class="p-2" onPress={() => press(id())}>
          <Text>Open pending</Text>
        </Button>
      )}</If>
      <Button accessibilityLabel="Leases" class="p-2" onPress={() => leases.set(`leases ${[...held].map(([id, count]) => `${id}:${count}`).join(" ")}`)}>
        <Text>Leases</Text>
      </Button>
      <Text>{leases()}</Text>
      <Button accessibilityLabel="Close" class="p-2" onPress={() => press(undefined)}>
        <Text>Close</Text>
      </Button>
    </View>
    <If when={shown()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
