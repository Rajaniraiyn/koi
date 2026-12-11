// What stays mounted as sessions are shown one after another: the real workspace over big stored sessions, each with a
// browser, a terminal and a changes panel opened. "Open n" shows session n. For the audit test (`audit.test.tsx`).
import { SessionStore } from "koi-store";
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { seedHeavy } from "../host/long-sessions";
import { sessionStore } from "../host/session-store";
import { createHost } from "../host";
import { inputListeners } from "../lib/input";
import { newPanelId, openPanelIn } from "../panels";
import { openSession } from "./nav";
import { Workspace } from "./workspace";

const ids = ["s0", "s1", "s2", "s3", "s4", "s5"];
const store = sessionStore("audit", SessionStore.inMemory());
await seedHeavy(store, ids, 300);
const host = createHost("audit", "audit", echoHarnesses, undefined, store);
await host.ready;
await host.addWorkspace("/work");
for (const id of ids) {
  const where = { host, workspace: "/work", session: id };
  openPanelIn(where, { kind: "changes" });
  openPanelIn(where, { kind: "terminal", id: newPanelId() });
  openPanelIn(where, { kind: "browser", url: "localhost:3000", id: newPanelId() });
}

mount(() => (
  <View {...inputListeners} class="flex-1 bg-background">
    <View class="flex-row">
      <Each of={ids}>
        {(id, at) => (
          <Button accessibilityLabel={`Open ${at()}`} class="px-2 py-1" onPress={() => openSession(host, id())}>
            <Text class="text-xs">{`Open ${at()}`}</Text>
          </Button>
        )}
      </Each>
    </View>
    <View class="flex-1"><Workspace /></View>
  </View>
));
