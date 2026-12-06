// A test-only app: the sidebar over a host whose agent is the echo harness (bills nothing), with three workspaces, a
// session waiting on an approval in each (the middle one's title alone without "Fix"), and the main pane beside it.
import { mount, View } from "nsh";
import { Workspace } from "../app/workspace";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { list } from "../ui/row";
import { entryOf } from "./machine";
import { MachineSection } from "./rows";
import { Sidebar } from "./sidebar";

const host = createHost("preview", "preview", echoHarnesses);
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
