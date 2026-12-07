// Test app: three workspaces, each with a session waiting on an approval.
import { previewHost } from "../preview";
import { mount, View } from "nsh";
import { Workspace } from "../app/workspace";
import { list } from "../ui/row";
import { entryOf } from "./machine";
import { MachineSection } from "./rows";
import { Sidebar } from "./sidebar";

const host = previewHost();
const titles = { "/alpha": "Fix the alpha build on every platform", "/beta": "Beta notes", "/gamma": "Fix gamma" };
for (const [path, title] of Object.entries(titles)) {
  await host.addWorkspace(path);
  await host.send(await host.createSession(path), `/rename ${title}`);
}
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
