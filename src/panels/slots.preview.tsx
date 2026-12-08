// Test-only app: the dock over two sessions of one workspace. The first has Files and a plan set up; the second is shown
// with nothing set up and its side panel opened, which is the launcher. Buttons switch between them, as the sidebar does.
import { previewHost } from "../preview";
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Workspace } from "../app/workspace";
import { openSession } from "../app/nav";
import { newPanelId, openPanelIn } from "./index";

const host = previewHost();
const ids: Record<string, string> = {};
async function make(name: string, panels: () => void) {
  ids[name] = await host.createSession("/work");
  panels();
}
const where = (name: string) => ({ host, workspace: "/work", session: ids[name] });
make("first", () => {
  openPanelIn(where("first"), { kind: "files" });
  openPanelIn(where("first"), { kind: "terminal", id: newPanelId() }, "bottom");
}).then(() =>
  make("second", () => openPanelIn(where("second"), { kind: "launcher", id: newPanelId() }, "right")).then(() => openSession(host, ids.second)),
);

const Switch = (props: { name: string }) => (
  <Button accessibilityLabel={`Show ${props.name}`} class="p-2" onPress={() => openSession(host, ids[props.name])}>
    <Text>{props.name}</Text>
  </Button>
);

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Switch name="first" />
      <Switch name="second" />
    </View>
    <View class="flex-1">
      <Workspace />
    </View>
  </View>
));
