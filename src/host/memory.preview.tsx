// Long stored sessions behind a real conversation, one shown at a time ("Open a" to "Open f", "Close"): for the memory test, which reads the process's memory while it opens, scrolls and closes them.
import { SessionStore } from "koi-store";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Conversation } from "../conversation/conversation";
import { echoHarnesses } from "../harness/echo";
import { seedSessions } from "./long-sessions";
import { sessionStore } from "./session-store";
import { createHost } from ".";

const ids = ["a", "b", "c", "d", "e", "f"];
const store = sessionStore("memory-preview", SessionStore.inMemory());
await seedSessions(store, ids, 500);
const host = createHost("memory-preview", "memory-preview", echoHarnesses, undefined, store);
await host.ready;
const shown = signal<string>();

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Each of={ids}>
        {(id) => (
          <Button accessibilityLabel={`Open ${id()}`} class="p-2" onPress={() => shown.set(id())}>
            <Text>{`Open ${id()}`}</Text>
          </Button>
        )}
      </Each>
      <Button accessibilityLabel="Close" class="p-2" onPress={() => shown.set(undefined)}>
        <Text>Close</Text>
      </Button>
    </View>
    <If when={shown()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
