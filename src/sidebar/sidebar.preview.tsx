// Test app: the desktop sidebar with one machine and one workspace beside the main pane.
import { mount, View } from "nsh";
import { Workspace } from "../app/workspace";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { list } from "../ui/row";
import { entryOf } from "./machine";
import { MachineSection } from "./rows";
import { Sidebar } from "./sidebar";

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
  </View>
));
