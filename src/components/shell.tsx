// The app's window content: on phones one stack (the sidebar, a session pushed
// over it); elsewhere the sidebar on the window's base beside the main pane,
// which floats over it as an island (noop's and macOS's inset panes). See
// app.tsx for the window and its menus.
import { cleanup, platform, View } from "nsh";
import { NavStack, Sheet } from "nsh/base";
import type { Host } from "../host";
import "../address";
import { hosts } from "../machines";
import { CommandPalette } from "./command-palette";
import { FolderPicker } from "./folder-picker";
import { Workspace } from "./workspace";
import { closeDrawer, dragSidebar, drawerOpen, island, narrow, phone, picking, type Route, sidebar, sidebarDocked, sidebarWidth, watchUnread } from "../nav";
import { watchSessions } from "../notify";
import { Home, Sidebar } from "../pages/home";
import { Settings } from "../pages/settings";
import { settingsOpen } from "../settings";
import { ConnectDialog, PairingCodeDialog } from "./pairing";
import { Session } from "../pages/session";
import { ResizeHandle } from "../ui/resize-handle";
import { paneTop } from "../ui/title-bar";
import { Toasts } from "../ui/toast";

/** The window has a system material behind it: macOS's sidebar material, Windows 11's Mica Alt (GTK draws none). */
export const material = platform.os === "macos" || platform.os === "windows";

function Page(props: { route: Route }) {
  const route = props.route;
  switch (route.name) {
    case "home":
      return <Home />;
    case "session":
      return <Session host={route.host} id={route.id} />;
    case "settings":
      // Popped (back, a swipe), Settings is closed.
      cleanup(() => settingsOpen.set(false));
      return <Settings />;
  }
}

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
    {/* A narrow window's sidebar, floating over its session. */}
    <Sheet
      open={narrow() && drawerOpen()}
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
    <If when={!phone}><CommandPalette /></If>
    <Toasts />
  </View>
);

