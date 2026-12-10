// Shared sidebar and command palette test app over one Echo workspace.
import { previewHost } from "../preview";
import { mount, View } from "nsh";
import { entryOf } from "../sidebar/machine";
import { SessionList } from "../sidebar/rows";
import { Sidebar } from "../sidebar/sidebar";
import { Toasts } from "../ui/toast";
import { CommandPalette } from "./command-palette";
import { Workspace } from "./workspace";

const host = previewHost();
host.addWorkspace("/work");
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="w-72">
      <Sidebar>
        <SessionList machines={[entryOf(host)]} />
      </Sidebar>
    </View>
    <View class="flex-1"><Workspace /></View>
    <CommandPalette />
    <Toasts />
  </View>
));
