// The window content: a phone's stack with the sidebar in a drawer; elsewhere the sidebar beside the
// main pane, with Settings in an owned window (or a dialog without windows). `app.tsx` owns the window and menus.
import { cleanup, PanResponder, Text, View } from "nsh";
import { NavPage, NavStack, Sheet } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { Head } from "nsh/web";
import { PanelLeft, PanelRight, SquarePen } from "nsh-icon-lucide";
import { isAvailable as hasWindows, Window } from "nsh/desktop";
import type { Host } from "../host";
import "./address";
import { hostById, hosts } from "../sync/machines";
import { requestComposerFocus } from "./focus";
import { CommandPalette } from "./command-palette";
import { FolderPicker } from "./folder-picker";
import { Workspace } from "./workspace";
import { closeDrawer, drawer, dragSidebar, drawerOpen, narrow, picking, reopenLastSession, type Route, settingsOpen, shown, sidebar, sidebarDocked, sidebarWidth, shownSession, watchUnread } from "./nav";
import { watchSessions } from "./notify";
import { Sidebar } from "../sidebar/sidebar";
import { runSessionAction, sessionActions } from "../sidebar/actions";
import { draftTarget, newSession, targetName, targetOf } from "../sidebar/model";
import { systemMenu } from "../ui/menu";
import { shareAnchor } from "./share";
import { compactWidth, Settings, settingsTitle } from "../settings/settings";
import { dockControls, keysIn, panelsIn, toggleDock } from "../panels";
import { waitingCount } from "./presence";
import { ConnectDialog, PairingCodeDialog } from "./pairing";
import { SignInSheet } from "./sign-in";
import { Dialog } from "../ui/dialog";
import { Header } from "../ui/header";
import { ResizeHandle } from "../ui/resize-handle";
import { hiddenTitleBar } from "../ui/title-bar";
import { Toasts } from "../ui/toast";
import { android, ios, island, material, phone, web } from "../lib/platform";
import { IconButton } from "../ui/button";

const openDrawer = () => drawerOpen.set(true);

/** A phone's New session: the draft, with the keyboard up. */
function newPrompt() {
  newSession();
  requestComposerFocus();
}

/** Under the phone's title: `folder · machine`, or that the machine is offline. */
function subtitle() {
  const here = shownSession();
  const target = here ? targetOf(here.host, here.session) : draftTarget();
  if (!target) return undefined;
  if (target.host.connected?.() === false) return `${target.host.name} · offline`;
  return `${targetName(target)} · ${target.host.name}`;
}

/** The dock a phone's Panels button presents: the bottom sheet when only it holds panels, else the right drawer. */
function panelSide() {
  const dock = dockControls();
  const layout = dock && panelsIn(dock.host, dock.workspace).layout;
  return !keysIn(layout?.right?.layout).length && keysIn(layout?.bottom?.layout).length ? "bottom" : "right";
}

/** A phone's first page: the session shown or the draft, under a bar with the sessions drawer and New session. */
function PhoneHome() {
  const title = () => shownSession()?.session.title ?? "New session";
  const sessions = () => <IconButton icon={PanelLeft} label="Sessions" onPress={openDrawer} />;
  const add = () => <IconButton icon={SquarePen} label="New session" onPress={newPrompt} />;
  const showPanels = () => toggleDock(panelSide());
  const right = () => (
    <View class="flex-row items-center">
      <If when={dockControls()}>
        <IconButton icon={PanelRight} label="Panels" onPress={showPanels} />
      </If>
      {add()}
    </View>
  );
  const titleView = () => (
    <View ref={shareAnchor()} class={ios ? "items-center" : "items-start"}>
      <Text class="line-clamp-1 text-base font-semibold text-foreground">{title()}</Text>
      <If when={subtitle()}>{(text) => <Text class="line-clamp-1 text-xs text-muted-foreground">{text()}</Text>}</If>
    </View>
  );
  const rightItems = () => {
    const here = shownSession();
    return [
      { key: "new", symbol: "square.and.pencil", label: "New session", onPress: newPrompt },
      ...(dockControls() ? [{ key: "panels", symbol: "sidebar.right", label: "Panels", onPress: showPanels }] : []),
      // The session's actions but New session, which the bar has.
      ...(here ? [{ key: "actions", symbol: "ellipsis", label: "Session actions", menu: systemMenu(sessionActions.filter((action) => action.id !== "new"), (id) => void runSessionAction(here.host, here.session, id)) }] : []),
    ];
  };
  // iOS: a swipe from the leading edge opens the drawer. Android keeps that edge for the system's Back.
  const edge = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dx > 10 && Math.abs(gesture.dy) < gesture.dx,
    onPanResponderRelease: (_, gesture) => gesture.dx > 40 && openDrawer(),
  });
  // Android: Back over a session opens the sessions; from there, or the draft, it leaves.
  if (android)
    BackHandler.on("press", () => {
      if (!shown() || drawerOpen() || sidebar.routes().length > 1) return false;
      openDrawer();
      return true;
    });
  return (
    <NavPage
      title={title()}
      headerTitle={titleView()}
      headerLeft={sessions()}
      headerRight={right()}
      ios={{ headerLeftSymbol: "sidebar.left", headerRightItems: rightItems() }}
      header={<Header title={title()} left={sessions()} right={right()} />}
    >
      <Workspace />
      <If when={ios}>
        <View {...edge.panHandlers} class="absolute inset-y-0 left-0 w-4" />
      </If>
    </NavPage>
  );
}

function Page(props: { route: Route }) {
  const route = props.route;
  switch (route.name) {
    case "home":
      return <PhoneHome />;
    case "settings":
      // Settings closes when its last page pops.
      cleanup(() => sidebar.routes().some((each) => each.name === "settings") || settingsOpen.set(false));
      return <Settings section={route.section} />;
  }
}

const closeSettings = () => settingsOpen.set(false);

/** Settings: a window owned by the main one, or a dialog where there are no windows. */
const SettingsWindow = () =>
  hasWindows ? (
    <Window
      id="settings"
      title={settingsTitle()}
      parent="main"
      open={settingsOpen()}
      onOpenChange={({ open }) => !open && closeSettings()}
      defaultSize={{ width: 880, height: 640 }}
      minSize={{ width: compactWidth, height: 420 }}
      defaultPosition="parentCenter"
      restoreBounds
      titleBar={hiddenTitleBar()}
      backdrop={material ? "sidebar" : undefined}
    >
      <Settings />
    </Window>
  ) : (
    <Dialog open={settingsOpen()} onClose={closeSettings} accessibilityLabel="Settings" class="m-auto h-[85%] w-full max-w-220 shrink overflow-hidden rounded-(--radius-pane) border border-border bg-background shadow-2xl">
      <Settings />
    </Dialog>
  );

/** Notifies about a machine's sessions and marks the ones that finish out of sight, while mounted. */
const Watch = (props: { host: Host }) => (watchSessions(props.host), watchUnread(props.host), null);

/** The sidebar beside the main pane, resizable by dragging its edge. */
function Split() {
  let drag: ReturnType<typeof dragSidebar> | undefined;
  return (
    <View class="flex-1 flex-row">
      <If when={sidebarDocked()}>
        {/* A terminal's sidebar has no island beside it to set it apart: a divider does. */}
        <View class={island ? "" : "border-r border-sidebar-border"} style={{ width: sidebarWidth() }}>
          <Sidebar />
        </View>
      </If>
      <If when={!narrow()}>
        <ResizeHandle label="Resize the sidebar" gap={!sidebarDocked()} onStart={() => (drag = dragSidebar())} onMove={(dx) => drag?.move(dx)} onEnd={() => drag?.end()} />
      </If>
      <View class="min-w-0 flex-1">
        <Workspace />
      </View>
    </View>
  );
}

/** The browser tab's title: the session shown (or Settings), prefixed by the waiting count. */
function tabTitle() {
  const waiting = waitingCount(hosts());
  const title = settingsOpen() ? "Settings" : (shownSession()?.session.title ?? "Koi");
  return waiting ? `(${waiting}) ${title}` : title;
}

export function App() {
  reopenLastSession(hostById);
  return (
    // The window's base: the system's sidebar material where there is one, else the theme's sidebar color.
    <View class={`flex-1 ${phone ? "bg-background" : material ? "bg-transparent" : "bg-sidebar"}`}>
      <If when={web}>
        <Head title={tabTitle()} />
      </If>
      <Each of={hosts()}>{(host) => <Watch host={host()} />}</Each>
      {phone ? <NavStack state={sidebar} class="flex-1">{(route) => <Page route={route} />}</NavStack> : <Split />}
      <Sheet
        open={drawer() && drawerOpen()}
        onOpenChange={({ open }) => !open && closeDrawer()}
        side="left"
        accessibilityLabel="Sidebar"
        backdropClass="bg-scrim"
        popupClass="m-(--pane-inset) w-(--drawer-width) overflow-hidden rounded-(--radius-pane) border border-sidebar-border bg-sidebar shadow-2xl"
      >
        <Sidebar floating />
      </Sheet>
      <If when={picking()}>{(host) => <FolderPicker host={host()} onClose={() => picking.set(undefined)} onChoose={(path) => host().addWorkspace(path)} />}</If>
      <PairingCodeDialog />
      <ConnectDialog />
      <SignInSheet />
      <If when={!phone}>
        <CommandPalette />
        <SettingsWindow />
      </If>
      <Toasts />
    </View>
  );
}
