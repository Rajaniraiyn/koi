// Test app: the desktop shell docked (the sidebar beside the main pane, as `App` lays it out) over a session of long
// wrapping replies, for watching the window's glides frame by frame: the sidebar sliding in and out, the dock's panels
// opening beside the conversation. Mock messages over the echo machine, never a real agent. "Old slide in" brings the
// sidebar in as the app did before `Steady` (a bare layout animation over the toggle, the list laid out in its first
// frame), for comparing the two; the slow ones take four seconds, so a screenshot catches them on the way.
import { previewHost } from "../preview";
import { LayoutAnimation, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import type { Host } from "../host";
import type { AgentMessage } from "../host/messages";
import { inputListeners } from "../lib/input";
import { groundClass, windowBackdrop } from "../lib/traits";
import { openInShown } from "../panels";
import { settle, structuralMove } from "../ui/motion";
import { pressSidebar, toggleSidebar } from "../ui/sidebar-layout";
import { Sidebar } from "../sidebar/sidebar";
import { MachineSection } from "../sidebar/rows";
import { entryOf } from "../sidebar/machine";
import { list } from "../ui/row";
import { hiddenTitleBar, islands } from "../ui/title-bar";
import { stacked } from "../ui/space";
import { openSession } from "./nav";
import { SidebarSide } from "./shell";
import { Workspace } from "./workspace";

const paragraph = (n: number) =>
  `Paragraph ${n}: the reply runs on long enough to wrap over several lines at any width the pane takes, so that a change of the pane's width shows at once in where every line breaks. ` +
  "When the sidebar slides in, the pane narrows and its lines break earlier; when it slides away, they run longer again.";
const messages: AgentMessage[] = Array.from({ length: 6 }, (_, n) => [
  { id: `u${n}`, role: "user" as const, parts: [{ type: "text" as const, text: `Question ${n}: how does the pane's text follow its width?` }] },
  { id: `a${n}`, role: "assistant" as const, parts: [{ type: "text" as const, text: [paragraph(3 * n), paragraph(3 * n + 1), paragraph(3 * n + 2)].join("\n\n"), state: "done" as const }] },
]).flat();

const desk = previewHost();
const host: Host = { ...desk, chat: () => ({ messages, status: "ready", error: undefined }) };
desk.addWorkspace("/work");
const ready = signal(false);
void desk.createSession("/work").then((id) => (openSession(host, id), ready.set(true)));

const Action = (props: { label: string; onPress: () => void }) => (
  <Button accessibilityLabel={props.label} class="px-2 py-1" onPress={props.onPress}>
    <Text class="text-xs text-muted-foreground">{props.label}</Text>
  </Button>
);

function Split() {
  return (
    <View class="flex-1 flex-row">
      <If when={!stacked()}>
        <SidebarSide>
          <Sidebar>
            <View class={`flex-1 ${list.inset}`}>
              <MachineSection machine={entryOf(desk)} />
            </View>
          </Sidebar>
        </SidebarSide>
      </If>
      <View testID="main-pane" desktop={{ windowDrag: islands() }} class="min-w-0 flex-1">
        <If when={ready()}>
          <Workspace />
        </If>
      </View>
    </View>
  );
}

function oldSlideIn() {
  LayoutAnimation.configureNext({ duration: settle, update: structuralMove });
  toggleSidebar();
}

/** Nine glides long (about four seconds), linear: a layout animation slow enough to look at its frames one by one. */
const stretched = 9 * settle;
const slow = { duration: stretched, update: { type: "linear", duration: stretched } } as const;

function slowOldSlideIn() {
  LayoutAnimation.configureNext(slow);
  toggleSidebar();
}

/** The app's own slide (`pressSidebar`, its glide and holds), its layout animation slowed as above. */
const configure = LayoutAnimation.configureNext;
function slowSlideIn() {
  LayoutAnimation.configureNext = (_, onEnd) => {
    LayoutAnimation.configureNext = configure;
    configure(slow, onEnd);
  };
  pressSidebar();
}

const Shell = () => (
  <View {...inputListeners} class={`flex-1 ${groundClass}`}>
    <Split />
    <View class="absolute bottom-0 left-0 flex-row">
      <Action label="Old slide in" onPress={oldSlideIn} />
      <Action label="Slow old slide in" onPress={slowOldSlideIn} />
      <Action label="Slow slide in" onPress={slowSlideIn} />
      <Action label="Open right panel" onPress={() => openInShown({ kind: "changes" }, "right")} />
    </View>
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
