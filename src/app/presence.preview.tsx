// Test-only app: one machine's sidebar beside its session, over the echo harness.
import { previewHost } from "../preview";
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { Workspace } from "./workspace";
import { watchUnread } from "./nav";
import { entryOf } from "../sidebar/machine";
import { SessionList } from "../sidebar/rows";
import { Sidebar } from "../sidebar/sidebar";
import { askBeforeQuitting, closePressed, closesAtOnce, showPresence } from "./presence";
import { busy } from "../host";

const host = previewHost();
host.addWorkspace("/work");
showPresence(() => [host]);
askBeforeQuitting(() => host.sessions().filter((session) => busy(session.status)).length);
const Watch = () => (watchUnread(host), null);
mount(() => (
  <Window id="main" title="Koi" closeOnPress={closesAtOnce()} onClosePress={closePressed}>
    <View class="flex-1 flex-row bg-background">
      <Watch />
      <View class="w-72">
        <Sidebar>
          <SessionList machines={[entryOf(host)]} />
        </Sidebar>
      </View>
      <View class="flex-1"><Workspace /></View>
    </View>
  </Window>
));
