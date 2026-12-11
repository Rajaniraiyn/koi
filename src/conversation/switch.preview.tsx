// Big stored sessions behind a real conversation, switched as the workspace does (the conversation is built again per
// session): "Open a" to "Open c", and "Close". Storage `turns` is the exchanges per session (2000 by default).
import { SessionStore } from "koi-store";
import { effect, mount, signal, Storage, Text, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { seedBusy, seedHeavy } from "../host/long-sessions";
import { sessionStore } from "../host/session-store";
import { createHost } from "../host";
import { Conversation } from "./conversation";

const ids = ["a", "b", "c"];
const turns = Number((await Storage.getItem("turns")) ?? 2000);
const store = sessionStore("switch-preview", SessionStore.inMemory());
if ((await Storage.getItem("kind")) === "busy") await seedBusy(store, ids, turns);
else await seedHeavy(store, ids, turns);
const delay = Number((await Storage.getItem("delay")) ?? 0);
const slow = delay ? { ...store, page: async (id: string, before?: number) => (await new Promise((resolve) => setTimeout(resolve, delay)), store.page(id, before)) } : store;
const host = createHost("switch-preview", "switch-preview", echoHarnesses, undefined, slow);
await host.ready;
const shown = signal<string>();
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
      <Each of={ids}>
        {(id) => (
          <Button accessibilityLabel={`Open ${id()}`} class="p-2" onPress={() => press(id())}>
            <Text>{`Open ${id()}`}</Text>
          </Button>
        )}
      </Each>
      <Button accessibilityLabel="Close" class="p-2" onPress={() => press(undefined)}>
        <Text>Close</Text>
      </Button>
    </View>
    <If when={shown()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
