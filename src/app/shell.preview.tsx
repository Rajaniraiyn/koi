// Test app: the desktop shell as `App` lays it out (the window's own title bar, the docked sidebar, its resize handle
// and the main pane), over one echo machine with one workspace, never a real agent. Buttons in the sidebar open the
// draft, a session, a panel beside the conversation and one in a split under it; it opens on the draft with a panel
// beside it.
import { previewHost } from "../preview";
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { inputListeners } from "../lib/input";
import { groundClass, windowBackdrop } from "../lib/traits";
import { newPanelId, openInShown, openPanelIn, splitShown } from "../panels";
import { SessionList } from "../sidebar/rows";
import { entryOf } from "../sidebar/machine";
import { draftId, startIn } from "../sidebar/model";
import { Sidebar } from "../sidebar/sidebar";
import { hiddenTitleBar, islands } from "../ui/title-bar";
import { openSession } from "./nav";
import { SidebarSide } from "./shell";
import { Workspace } from "./workspace";
import { stacked } from "../ui/space";

const host = previewHost();
host.addWorkspace("/work");
// It opens on the draft with a panel beside the conversation, the state the title bar has most to lay out in.
startIn({ host, path: "/work" });
openPanelIn({ host, workspace: "/work", draft: draftId() }, { kind: "changes" });

const Action = (props: { label: string; onPress: () => void }) => (
  <Button accessibilityLabel={props.label} class="px-2 py-1" onPress={props.onPress}>
    <Text class="text-xs text-muted-foreground">{props.label}</Text>
  </Button>
);

const actions = [
  { label: "Show draft", run: () => startIn({ host, path: "/work" }) },
  { label: "Show session", run: async () => openSession(host, await host.createSession("/work")) },
  { label: "Open a panel beside", run: () => openInShown({ kind: "changes" }) },
  { label: "Split a panel below", run: () => splitShown("down", { kind: "terminal", id: newPanelId() }) },
];

function Split() {
  return (
    <View class="flex-1 flex-row">
      <If when={!stacked()}>
        <SidebarSide>
          <Sidebar>
            <View class="flex-1">
              <SessionList machines={[entryOf(host)]} />
              <Each of={actions}>{(action) => <Action label={action().label} onPress={() => void action().run()} />}</Each>
            </View>
          </Sidebar>
        </SidebarSide>
      </If>
      <View desktop={{ windowDrag: islands() }} class="min-w-0 flex-1">
        <Workspace />
      </View>
    </View>
  );
}

const Shell = () => (
  <View {...inputListeners} class={`flex-1 ${groundClass}`}>
    <Split />
  </View>
);

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1400, height: 800 }} titleBar={hiddenTitleBar()} backdrop={windowBackdrop}>
      {Shell}
    </Window>
  ) : (
    <Shell />
  ),
);
