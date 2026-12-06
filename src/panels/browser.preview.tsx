// Test-only app: a browser panel at a dev server's address, with the tab title the page gives it shown above.
import { mount, signal, Text, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { BrowserPanel, type BrowserData } from "./browser";
import { keyOf, openPanelIn, panelActions, panelTitle } from "./index";

const host = createHost("preview", "preview", echoHarnesses);
const panel: BrowserData = { kind: "browser", url: "localhost:3000", id: "b1" };
const session = signal<string>();
host.createSession("/work").then((id) => {
  openPanelIn(host, "/work", panel);
  session.set(id);
});

mount(() => (
  <View class="flex-1 bg-background">
    <Text>{`Title ${panelTitle(host, "/work", keyOf(panel)) ?? "none"}`}</Text>
    <View class="flex-1">
      <If when={session()}>{(id) => <BrowserPanel host={host} workspace="/work" session={id()} panel={panel} {...panelActions(host, "/work", keyOf(panel))} />}</If>
    </View>
  </View>
));
