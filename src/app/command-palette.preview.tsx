// A test-only app: the sidebar, the main pane and the command palette over a
// host whose agent is the echo harness (bills nothing), with one workspace; the
// commands bind their keystrokes as they load (`commands.ts`).
import { mount, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { entryOf } from "../sidebar/machine";
import { MachineSection } from "../sidebar/rows";
import { Sidebar } from "../sidebar/sidebar";
import { list } from "../ui/row";
import { Toasts } from "../ui/toast";
import { CommandPalette } from "./command-palette";
import { Workspace } from "./workspace";

const host = createHost("preview", "preview", echoHarnesses);
host.addWorkspace("/work");
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="w-72">
      <Sidebar>
        <View class={`flex-1 ${list.inset}`}><MachineSection machine={entryOf(host)} /></View>
      </Sidebar>
    </View>
    <View class="flex-1"><Workspace /></View>
    <CommandPalette />
    <Toasts />
  </View>
));
