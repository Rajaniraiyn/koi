// Test and screenshot app: the sidebar's drafts beside the main pane, over one echo machine (never a real agent). Two
// workspaces and one session; "koi" holds two new-conversation drafts (one long, one of files only) and a session with a
// draft of its own, "nsh" one more. Stacked (a phone, a narrow window) the sidebar alone fills the page.
import { previewHost } from "../preview";
import { mount, View } from "nsh";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { newDraftKey, setDraft } from "../composer/drafts";
import { setAttachments } from "../composer/files";
import { Draft } from "../app/draft";
import { openSession, shown } from "../app/nav";
import { SidebarSide } from "../app/shell";
import { Conversation } from "../conversation/conversation";
import { groundClass, windowBackdrop } from "../lib/traits";
import { list } from "../ui/row";
import { stacked } from "../ui/space";
import { hiddenTitleBar, islands } from "../ui/title-bar";
import { entryOf } from "./machine";
import { draftTarget } from "./model";
import { MachineSection } from "./rows";
import { Sidebar } from "./sidebar";

const host = previewHost();
await host.addWorkspace("/src/nsh");
await host.addWorkspace("/src/koi");
const session = await host.createSession("/src/koi");
await host.send(session, "/rename Sidebar rows and grouping");
await host.send(await host.createSession("/src/koi"), "/rename Composer pill at rest");

setDraft(host, session, "Also fold the rows of a closed workspace into one line");
setDraft(host, newDraftKey("long"), "Make the sidebar list every unsent prompt under its workspace, so a half-written idea is one tap away from where it was left, on a phone as on a desktop", "/src/koi");
setAttachments(host, newDraftKey("files"), [{ mediaType: "image/png", data: "AAAA", name: "mock.png" }]);
setDraft(host, newDraftKey("files"), "", "/src/koi");
setDraft(host, newDraftKey("nsh"), "Why does the list recycle rows twice?\nSecond line stays out of the row", "/src/nsh");
// Open on a session so a draft's selection is the test's to make.
openSession(host, session);

const Machines = () => (
  <View class={`flex-1 ${list.inset} ${list.sections}`}>
    <MachineSection machine={entryOf(host)} />
  </View>
);

const Split = () =>
  stacked() ? (
    <Sidebar>
      <Machines />
    </Sidebar>
  ) : (
    <View class="flex-1 flex-row">
      <SidebarSide>
        <Sidebar>
          <Machines />
        </Sidebar>
      </SidebarSide>
      <View desktop={{ windowDrag: islands() }} class="min-w-0 flex-1">
        {/* The pane's two faces, as the workspace lays them out (its docks are not this test's). */}
        <If when={shown()} else={<If when={draftTarget()}>{(target) => <Draft target={target()} />}</If>}>
          {(open) => <Conversation host={open().host} id={open().id} />}
        </If>
      </View>
    </View>
  );

// No input listeners at the root: a test's press stays the platform's own pointer (a mouse on the desktops, a finger on the
// phones), so a chip a pointer's hover shows is there to press.
const Shell = () => (
  <View class={`flex-1 ${groundClass}`}>
    <Split />
  </View>
);

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1100, height: 720 }} titleBar={hiddenTitleBar()} backdrop={windowBackdrop}>
      {Shell}
    </Window>
  ) : (
    <Shell />
  ),
);
