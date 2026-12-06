// Test app: the desktop shell as `App` lays it out (the window's own title bar, the docked sidebar, its resize handle
// and the main pane), over one echo machine with one workspace, never a real agent. Buttons in the sidebar open the
// draft, a session, and panels in the right and bottom docks; it opens on the draft with a panel on the right.
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { inputListeners } from "../lib/input";
import { windowMaterial } from "../lib/traits";
import { newPanelId, openPanelIn } from "../panels";
import { MachineSection } from "../sidebar/rows";
import { entryOf } from "../sidebar/machine";
import { startIn } from "../sidebar/model";
import { Sidebar } from "../sidebar/sidebar";
import { ResizeHandle } from "../ui/resize-handle";
import { list } from "../ui/row";
import { gap, headerHeight, hiddenTitleBar, islands } from "../ui/title-bar";
import { dragSidebar, nudgeSidebar, openSession, resetSidebar, sidebarDocked, sidebarWidth } from "./nav";
import { Workspace } from "./workspace";
import { stacked } from "../ui/space";

const host = createHost("preview", "preview", echoHarnesses);
host.addWorkspace("/work");
// It opens on the draft with a panel in the right dock, the state the title bar has most to lay out in.
startIn({ host, path: "/work" });
openPanelIn(host, "/work", { kind: "changes" }, "right");

const Action = (props: { label: string; onPress: () => void }) => (
  <Button accessibilityLabel={props.label} class="px-2 py-1" onPress={props.onPress}>
    <Text class="text-xs text-muted-foreground">{props.label}</Text>
  </Button>
);

const actions = [
  { label: "Show draft", run: () => startIn({ host, path: "/work" }) },
  { label: "Show session", run: async () => openSession(host, await host.createSession("/work")) },
  { label: "Open right panel", run: () => openPanelIn(host, "/work", { kind: "changes" }, "right") },
  { label: "Open bottom panel", run: () => openPanelIn(host, "/work", { kind: "terminal", id: newPanelId() }, "bottom") },
];

function Split() {
  let drag: ReturnType<typeof dragSidebar> | undefined;
  return (
    <View class="flex-1 flex-row">
      <If when={sidebarDocked()}>
        <View style={{ width: sidebarWidth() }}>
          <Sidebar>
            <View class={`flex-1 ${list.inset}`}>
              <MachineSection machine={entryOf(host)} />
              <Each of={actions}>{(action) => <Action label={action().label} onPress={() => void action().run()} />}</Each>
            </View>
          </Sidebar>
        </View>
      </If>
      <If when={!stacked()}>
        <ResizeHandle label="Resize the sidebar" width={sidebarDocked() ? gap() / 2 : gap()} top={headerHeight()} onStart={() => (drag = dragSidebar())} onMove={(dx) => drag?.move(dx)} onEnd={() => drag?.end()} onReset={resetSidebar} onStep={nudgeSidebar} />
      </If>
      <View desktop={{ windowDrag: islands() }} class="min-w-0 flex-1">
        <Workspace />
      </View>
    </View>
  );
}

const Shell = () => (
  <View {...inputListeners} class={`flex-1 ${windowMaterial ? "bg-transparent" : "bg-sidebar"}`}>
    <Split />
  </View>
);

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1400, height: 800 }} titleBar={hiddenTitleBar()} backdrop={windowMaterial ? "sidebar" : undefined}>
      {Shell}
    </Window>
  ) : (
    <Shell />
  ),
);
