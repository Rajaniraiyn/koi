// A test-only app: a host with three warm chats and a look at how many it keeps. `away.test.ts` takes the app out of sight and back.
import "../app/theme";
import { SessionStore } from "koi-store";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../ui/button";
import { echoHarnesses } from "../harness/echo";
import { createHost } from ".";
import { seedHeavy } from "./long-sessions";
import { sessionStore } from "./session-store";

const store = sessionStore("away-preview", SessionStore.inMemory());
const ids = ["a", "b", "c"];
const looked = signal("not looked");
const host = seedHeavy(store, ids, 10, 500).then(() => {
  const made = createHost("away-preview", "away", echoHarnesses, undefined, store, undefined, { warm: 3 });
  return made.ready.then(() => made);
});

/** Opens each session as a view does, lets it go: all three stay warm. */
async function visit() {
  const made = await host;
  for (const id of ids) {
    const release = made.retainChat(id);
    const chat = made.chat(id);
    while (!chat.messages.length) await new Promise((resolve) => setTimeout(resolve, 5));
    release();
  }
  looked.set("visited");
}

const look = async () => looked.set(`warm ${(await host).warmChats().length}`);

mount(() => (
  <View class="flex-1 items-center justify-center gap-2 bg-background">
    <Text class="text-foreground">{looked()}</Text>
    <Button label="Visit" onPress={visit} />
    <Button label="Look" onPress={look} />
  </View>
));
