// Test-only app: one machine's sidebar beside its session, over the echo harness.
import { previewHost } from "../preview";
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { Workspace } from "./workspace";
import { watchUnread } from "./nav";
import { entryOf } from "../sidebar/machine";
import { MachineSection } from "../sidebar/rows";
import { Sidebar } from "../sidebar/sidebar";
import { hideMain, hidesOnClose, showPresence } from "./presence";

const host = previewHost();
host.addWorkspace("/work");
showPresence(() => [host]);
const Watch = () => (watchUnread(host), null);
mount(() => (
  <Window id="main" title="Koi" closeOnPress={!hidesOnClose} onClosePress={hidesOnClose ? hideMain : undefined}>
    <View class="flex-1 flex-row bg-background">
      <Watch />
      <View class="w-72">
        <Sidebar>
          <View class="flex-1 px-2"><MachineSection machine={entryOf(host)} /></View>
        </Sidebar>
      </View>
      <View class="flex-1"><Workspace /></View>
    </View>
  </Window>
));
