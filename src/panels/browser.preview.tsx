// A test-only app: a session's browser panel at a dev server's address, with
// the title the page gives its tab below it.
import { mount, signal, Text, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { BrowserPanel } from "./browser";
import { keyOf, openPanelIn, type Panel, panelTitle } from "./index";

const host = createHost("preview", echoHarnesses);
const panel: Extract<Panel, { kind: "browser" }> = { kind: "browser", url: "localhost:3000", id: "b1" };
const session = signal<string>();
host.createSession("/work").then((id) => {
  openPanelIn(host, "/work", panel);
  session.set(id);
});

mount(() => (
  <View class="flex-1 bg-background">
    <Text>{`Title ${panelTitle(host, "/work", keyOf(panel)) ?? "none"}`}</Text>
    <View class="flex-1">
      <If when={session()}>{(id) => <BrowserPanel host={host} workspace="/work" session={id()} panel={panel} />}</If>
    </View>
  </View>
));
