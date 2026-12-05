// The app's window content: on phones one stack (the session shown, Settings'
// pages pushed over it) and the sidebar in a drawer; elsewhere the sidebar on
// the window's base beside the main pane, which floats over it as an island
// (noop's and macOS's inset panes), and Settings in a window of its own, owned
// by the main one (macOS's Settings window; a centered owned window on Windows
// and Linux), or a dialog where there are no windows (the web, a tablet, a
// terminal). See app.tsx for the window and its menus.
import { cleanup, PanResponder, platform, View } from "nsh";
import { NavPage, NavStack, Sheet } from "nsh/base";
import { Haptics, isAvailable as mobile } from "nsh/mobile";
import { PanelLeft, Plus } from "nsh-icon-lucide";
import { isAvailable as hasWindows, Window } from "nsh/desktop";
import type { Host } from "../host";
import "../address";
import { hosts } from "../machines";
import { CommandPalette } from "./command-palette";
import { FolderPicker } from "./folder-picker";
import { Workspace } from "./workspace";
import { closeDrawer, drawer, dragSidebar, drawerOpen, island, narrow, phone, picking, type Route, shown, sidebar, sidebarDocked, sidebarWidth, watchUnread } from "../nav";
import { watchSessions } from "../notify";
import { newSession, Sidebar } from "../pages/home";
import { Settings } from "../pages/settings";
import { settingsOpen } from "../settings";
import { ConnectDialog, PairingCodeDialog } from "./pairing";
import { Dialog } from "../ui/dialog";
import { Header } from "../ui/header";
import { IconButton } from "../ui/icon-button";
import { ResizeHandle } from "../ui/resize-handle";
import { paneTop } from "../ui/title-bar";
import { Toasts } from "../ui/toast";

/** The window has a system material behind it: macOS's sidebar material, Windows 11's Mica Alt (GTK draws none). */
export const material = platform.os === "macos" || platform.os === "windows";

/** Opens the phone's drawer, with the system's tap where it has one. */
function openDrawer() {
  if (mobile) Haptics.selection();
  drawerOpen.set(true);
}

/**
 * A phone's first page, as chat apps open: the session shown, or a new session's draft, under a bar with the sessions
 * (the drawer, also a swipe from the leading edge) and New session.
 */
function PhoneHome() {
  const title = () => shown()?.host.sessions().find((session) => session.id === shown()?.id)?.title ?? "New session";
  const sessions = () => <IconButton icon={PanelLeft} label="Sessions" onPress={openDrawer} />;
  const add = () => <IconButton icon={Plus} label="New session" onPress={newSession} />;
  const edge = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dx > 10 && Math.abs(gesture.dy) < gesture.dx,
    onPanResponderRelease: (_, gesture) => gesture.dx > 40 && openDrawer(),
  });
  return (
    <NavPage title={title()} headerLeft={sessions()} headerRight={add()} header={<Header title={title()} left={sessions()} right={add()} />}>
      <Workspace />
      <View {...edge.panHandlers} class="absolute inset-y-0 left-0 w-4" />
    </NavPage>
  );
}

function Page(props: { route: Route }) {
  const route = props.route;
  switch (route.name) {
    case "home":
      return <PhoneHome />;
    case "settings":
      // Its last page popped (back, a swipe), Settings is closed.
      cleanup(() => sidebar.routes().some((each) => each.name === "settings") || settingsOpen.set(false));
      return <Settings section={route.section} />;
  }
}

const closeSettings = () => settingsOpen.set(false);

/** Settings beside the session: a window owned by the main one, or a dialog where there are no windows. */
const SettingsWindow = () =>
  hasWindows ? (
    <Window
      id="settings"
      title="Settings"
      parent="main"
      open={settingsOpen()}
      onOpenChange={({ open }) => !open && closeSettings()}
      defaultSize={{ width: 880, height: 640 }}
      minSize={{ width: 560, height: 420 }}
      defaultPosition="parentCenter"
    >
      <Settings />
    </Window>
  ) : (
    <Dialog open={settingsOpen()} onClose={closeSettings} accessibilityLabel="Settings" class="m-auto h-[85%] w-full max-w-220 shrink overflow-hidden rounded-(--radius-pane) border border-border bg-background shadow-2xl">
      <Settings />
    </Dialog>
  );

/** Notifies about a machine's sessions, and marks the ones that finish out of sight, while it is connected. */
const Watch = (props: { host: Host }) => (watchSessions(props.host), watchUnread(props.host), null);

/**
 * The desktop's main pane: an island inset on the window's base, its corners nested in the window's (on Windows it
 * meets the window's top right corner, where the caption buttons are: `title-bar.tsx`), or the plain pane in a terminal.
 */
const cornered = platform.os === "windows";
const pane = () =>
  island
    ? `mb-(--pane-inset) ${cornered ? "" : "mr-(--pane-inset)"} ${narrow() ? "ml-(--pane-inset)" : ""} overflow-hidden rounded-(--radius-pane) ${cornered ? "rounded-tr-none" : ""} border border-line bg-background shadow-xs`
    : "bg-background";

/** The sidebar beside the main pane, its edge dragged to resize it, snapping shut and open again as VS Code's does. */
function Split() {
  let drag: ReturnType<typeof dragSidebar> | undefined;
  return (
    <View class="flex-1 flex-row">
      <If when={sidebarDocked()}>
        <View style={{ width: sidebarWidth() }}>
          <Sidebar />
        </View>
      </If>
      <If when={!narrow()}>
        <ResizeHandle label="Resize the sidebar" gap={!sidebarDocked()} onStart={() => (drag = dragSidebar())} onMove={(dx) => drag?.move(dx)} onEnd={() => drag?.end()} />
      </If>
      <View class={`min-w-0 flex-1 ${pane()}`} style={{ marginTop: island ? paneTop() : 0 }}>
        <Workspace />
      </View>
    </View>
  );
}

export const App = () => (
  // The window's base: the system's sidebar material where the window has one (macOS, Windows 11's Mica Alt), else
  // the theme's sidebar color; the sidebar sits on it and the main pane floats over it.
  <View class={`flex-1 ${phone ? "bg-background" : material ? "bg-transparent" : "bg-sidebar"}`}>
    <Each of={hosts()}>{(host) => <Watch host={host()} />}</Each>
    {phone ? <NavStack state={sidebar} class="flex-1">{(route) => <Page route={route} />}</NavStack> : <Split />}
    {/* A phone's or a narrow window's sidebar, floating over its session. */}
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
    <If when={!phone}>
      <CommandPalette />
      <SettingsWindow />
    </If>
    <Toasts />
  </View>
);

