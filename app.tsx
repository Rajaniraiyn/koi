// The app shell: on phones one stack (the sidebar, a session pushed over it);
// elsewhere a sidebar beside one session at a time: it resizes within a range,
// collapses when dropped below it, and hides and shows (Mod+B). A window
// narrower than 760 points collapses it (T3 Code's `collapseOnResize`); Mod+B
// then lays it over the session as a sheet. On the desktops the app draws its
// own title bar (nsh's `TitleBar`, src/ui/title-bar.tsx): the sidebar's header
// and the session's bar share the window's top row with its controls, at the
// platform's height: Windows' 32-point caption, GTK's 46-point header bar, and
// on macOS the unified toolbar's 52 points, as a window with a sidebar and a
// toolbar has there (macOS's bare title bar, 28 points, is for windows with
// nothing in it). On macOS the sidebar is the system's sidebar material, and
// the commands are in the menu bar too, with the system's App, Edit and Window
// menus; Windows and Linux have no menu bar under a drawn title bar.
import { cleanup, keymap, mount, platform, View } from "nsh";
import { NavStack, ResizablePanel, ResizablePanelGroup, Sheet } from "nsh/base";
import { Menu, Window } from "nsh/desktop";
import type { Host } from "./src/host";
import { hosts } from "./src/machines";
import { CommandPalette, commands, showCommands, togglePalette } from "./src/components/command-palette";
import { FolderPicker } from "./src/components/folder-picker";
import { Workspace } from "./src/components/workspace";
import { closeDrawer, drawerOpen, narrow, phone, picking, resizeSidebar, type Route, sidebar, sidebarDocked, sidebarRange, sidebarWidth, watchUnread } from "./src/nav";
import { watchSessions } from "./src/notify";
import { Home, Sidebar } from "./src/pages/home";
import { Settings } from "./src/pages/settings";
import { settingsOpen } from "./src/settings";
import { ConnectDialog, PairingCodeDialog } from "./src/components/pairing";
import { Session } from "./src/pages/session";
import { Toasts } from "./src/ui/toast";

const mac = platform.os === "macos";

for (const command of commands) if (command.shortcut) keymap.bind(command.shortcut, () => void command.run());
if (mac) {
  const item = (id: string) => {
    const command = commands.find((each) => each.id === id);
    return command && { label: command.title, shortcut: command.shortcut, onSelect: () => void command.run() };
  };
  Menu.setApplicationMenu([
    { label: "Koi", submenu: [{ role: "about" }, { type: "separator" }, { ...item("settings"), label: "Settings…" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, { type: "separator" }, { role: "quit" }] },
    { label: "File", submenu: [item("new-session"), item("new-scratch"), { type: "separator" }, { role: "close" }] },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    {
      label: "View",
      submenu: [{ label: "Command Palette…", shortcut: "mod+k", onSelect: togglePalette }, { label: "Commands…", shortcut: "mod+shift+p", onSelect: showCommands }, { type: "separator" }, item("sidebar"), item("previous"), item("next"), { type: "separator" }, { role: "toggleFullScreen" }],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
  ]);
}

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

const App = () => (
  <View class={`flex-1 ${mac ? "bg-transparent" : "bg-background"}`}>
    <Each of={hosts()}>{(host) => <Watch host={host()} />}</Each>
    {phone ? (
      <NavStack state={sidebar} class="flex-1">{(route) => <Page route={route} />}</NavStack>
    ) : (
      <ResizablePanelGroup
        class="flex-1"
        onResize={({ sizes }) => sidebarDocked() && resizeSidebar(sizes[0])}
        handleClass="w-px bg-sidebar-border group-hover:bg-ring group-active:bg-ring"
        handleAccessibilityLabel="Resize the sidebar"
      >
        <ResizablePanel size={sidebarWidth()} minSize={sidebarRange.floor} maxSize={sidebarRange.max} fixed visible={sidebarDocked()}>
          <Sidebar />
        </ResizablePanel>
        <ResizablePanel minSize={360}>
          <Workspace />
        </ResizablePanel>
      </ResizablePanelGroup>
    )}
    {/* A narrow window's sidebar, over its session. */}
    <Sheet
      open={narrow() && drawerOpen()}
      onOpenChange={({ open }) => !open && closeDrawer()}
      side="left"
      accessibilityLabel="Sidebar"
      backdropClass="bg-scrim"
      popupClass="w-72 border-r border-sidebar-border bg-sidebar shadow-2xl"
    >
      <Sidebar />
    </Sheet>
    <If when={picking()}>{(host) => <FolderPicker host={host()} onClose={() => picking.set(undefined)} onChoose={(path) => host().addWorkspace(path)} />}</If>
    <PairingCodeDialog />
    <ConnectDialog />
    <If when={!phone}><CommandPalette /></If>
    <Toasts />
  </View>
);

mount(() => (
  <Window
    id="main"
    title="Koi"
    defaultSize={{ width: 1180, height: 760 }}
    minSize={{ width: 640, height: 420 }}
    // The app's own title bar, one row with the window's controls, at the platform's height (macOS: its unified
    // toolbar's, the traffic lights centered in it; Windows and GTK: their own).
    titleBar={mac ? { style: "hidden", height: 52 } : { style: "hidden" }}
    backdrop={mac ? "sidebar" : undefined}
  >
    {App}
  </Window>
));
