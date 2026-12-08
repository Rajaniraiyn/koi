// Test-only app: a browser panel at a dev server's address, with the tab title the page gives it shown above.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { BrowserPanel, type BrowserData } from "./browser";
import { keyIn, openPanelIn, panelActions, panelTitle } from "./index";

const host = previewHost();
const panel: BrowserData = { kind: "browser", url: "localhost:3000", id: "b1" };
const where = { host, workspace: "/work" };
const key = keyIn(where, panel);
const session = signal<string>();
host.createSession("/work").then((id) => {
  openPanelIn(where, panel);
  session.set(id);
});

mount(() => (
  <View class="flex-1 bg-background">
    <Text>{`Title ${panelTitle(key) ?? "none"}`}</Text>
    <View class="flex-1">
      <If when={session()}>{(id) => <BrowserPanel host={host} workspace="/work" session={id()} panel={panel} {...panelActions(() => where, key)} />}</If>
    </View>
  </View>
));
