// A test-only app: the sidebar, the main pane and the command palette over a
// host whose agent is the echo harness (bills nothing), with one workspace; its
// commands bound as app.tsx binds them.
import { mount, View } from "nsh";
import { appKey } from "../ui/app-keys";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { Machine, Sidebar } from "../sidebar/sidebar";
import { Toasts } from "../ui/toast";
import { CommandPalette, commands } from "./command-palette";
import { Workspace } from "./workspace";

const host = createHost("preview", echoHarnesses);
host.addWorkspace("/work");
for (const command of commands) if (command.shortcut) appKey(command.shortcut, () => void command.run());
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="w-72">
      <Sidebar>
        <View class="flex-1 px-2"><Machine host={host} /></View>
      </Sidebar>
    </View>
    <View class="flex-1"><Workspace /></View>
    <CommandPalette />
    <Toasts />
  </View>
));
