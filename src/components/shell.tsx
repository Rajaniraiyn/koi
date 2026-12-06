// The app's window content: on phones one stack (the session shown, Settings'
// pages pushed over it) and the sidebar in a drawer; elsewhere the sidebar on
// the window's base beside the main pane, which floats over it as an island
// (noop's and macOS's inset panes; edge to edge in a narrow window, as
// libadwaita's collapses), and Settings in a window of its own, owned by the
// main one (macOS's Settings window; a centered owned window on Windows and
// Linux), or a dialog where there are no windows (the web, a tablet, a
// terminal). See app.tsx for the window and its menus.
import { cleanup, PanResponder, platform, Text, View } from "nsh";
import { NavPage, NavStack, Sheet } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { Head } from "nsh/web";
import { PanelLeft, PanelRight, SquarePen } from "nsh-icon-lucide";
import { isAvailable as hasWindows, type MenuItem, Window } from "nsh/desktop";
import { type Host, scratchPath, type SessionInfo } from "../host";
import "../address";
import { hostNamed, hosts } from "../machines";
import { requestComposerFocus } from "../focus";
import { CommandPalette } from "./command-palette";
import { FolderPicker } from "./folder-picker";
import { Workspace } from "./workspace";
import { closeDrawer, drawer, dragSidebar, drawerOpen, island, narrow, phone, picking, reopenLastSession, type Route, shown, sidebar, sidebarDocked, sidebarWidth, watchUnread } from "../nav";
import { watchSessions } from "../notify";
import { draftTarget, folderName, newSession, runSessionAction, sessionActions, Sidebar } from "../pages/home";
import { compactWidth, Settings, settingsTitle } from "../pages/settings";
import { keysIn, panelsOf, toggleDock } from "../panels";
import { waitingCount } from "../presence";
import { look, settingsOpen } from "../settings";
import { ConnectDialog, PairingCodeDialog } from "./pairing";
import { Dialog } from "../ui/dialog";
import { Header } from "../ui/header";
import { IconButton } from "../ui/icon-button";
import { ResizeHandle } from "../ui/resize-handle";
import { hiddenTitleBar, material, paneTop } from "../ui/title-bar";
import { Toasts } from "../ui/toast";

export { material };

/** The session shown, with its info. */
function current(): { host: Host; session: SessionInfo } | undefined {
  const at = shown();
  const session = at?.host.sessions().find((each) => each.id === at.id);
  return at && session ? { host: at.host, session } : undefined;
}

/** Opens the phone's drawer (no haptic: iOS's and Android's drawers have none). */
const openDrawer = () => drawerOpen.set(true);

/** A phone's New session: the draft, with the keyboard up for its prompt (the one time a phone raises it unasked). */
function newPrompt() {
  newSession();
  requestComposerFocus();
}

/** The session actions as iOS's header menu: SF Symbols for the sidebar's and the bar's Lucide icons. */
const symbols = { copy: "doc.on.doc", share: "square.and.arrow.up", delete: "trash" };
const actionMenu = (host: Host, session: SessionInfo): MenuItem[] =>
  sessionActions.flatMap((action) =>
    action.id === "new" ? [] : [{ label: action.label, symbol: symbols[action.id], destructive: action.id === "delete", onSelect: () => void runSessionAction(host, session, action.id) }],
  );

/** Under the phone's title: where the session (or the draft) runs, `folder · machine`, or that its machine is offline. */
function subtitle() {
  const here = current();
  const host = here?.host ?? draftTarget()?.host;
  const path = here?.session.workspace ?? draftTarget()?.path;
  if (!host || !path) return undefined;
  if (host.connected?.() === false) return `${host.name} · offline`;
  return `${path === scratchPath(host.home) ? "No workspace" : folderName(path)} · ${host.name}`;
}

/** The dock a phone's Panels button presents: the right one's drawer, or the terminals' sheet when only they are open; none without panels. */
function panelSide() {
  const here = current();
  const layout = here && panelsOf(here.host, here.session.id).layout;
  if (keysIn(layout?.right?.layout).length) return "right";
  return keysIn(layout?.bottom?.layout).length ? "bottom" : undefined;
}

/**
 * A phone's first page, as chat apps open: the session shown, or a new session's draft, under a bar with the sessions
 * (the drawer; on iOS also a swipe from the leading edge, on Android Back) and New session; on iOS the system's bar
 * buttons, the session's actions in its ⋯ menu.
 */
function PhoneHome() {
  const title = () => current()?.session.title ?? "New session";
  const sessions = () => <IconButton icon={PanelLeft} label="Sessions" onPress={openDrawer} />;
  const add = () => <IconButton icon={SquarePen} label="New session" onPress={newPrompt} />;
  /** The session's panels (a file, the changes a link opened), once it has some: their drawer or sheet over the conversation. */
  const showPanels = () => {
    const side = panelSide();
    if (side) toggleDock(side);
  };
  const right = () => (
    <View class="flex-row items-center">
      <If when={panelSide()}>
        <IconButton icon={PanelRight} label="Panels" onPress={showPanels} />
      </If>
      {add()}
    </View>
  );
  const titleView = () => (
    <View class={platform.os === "ios" ? "items-center" : "items-start"}>
      <Text class="line-clamp-1 text-base font-semibold text-foreground">{title()}</Text>
      <If when={subtitle()}>{(text) => <Text class="line-clamp-1 text-xs text-muted-foreground">{text()}</Text>}</If>
    </View>
  );
  const rightItems = () => {
    const here = current();
    return [
      { key: "new", symbol: "square.and.pencil", label: "New session", onPress: newPrompt },
      ...(panelSide() ? [{ key: "panels", symbol: "sidebar.right", label: "Panels", onPress: showPanels }] : []),
      ...(here ? [{ key: "actions", symbol: "ellipsis", label: "Session actions", menu: actionMenu(here.host, here.session) }] : []),
    ];
  };
  // iOS: a swipe from the leading edge opens the drawer. Android keeps that edge for the system's Back.
  const edge = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dx > 10 && Math.abs(gesture.dy) < gesture.dx,
    onPanResponderRelease: (_, gesture) => gesture.dx > 40 && openDrawer(),
  });
  // Android: Back over a session opens the sessions (as Gmail's does); from there, or the draft, it leaves as the system's predictive back shows.
  if (platform.os === "android")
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
      <If when={platform.os === "ios"}>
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
      // Its last page popped (back, a swipe), Settings is closed.
      cleanup(() => sidebar.routes().some((each) => each.name === "settings") || settingsOpen.set(false));
      return <Settings section={route.section} />;
  }
}

const closeSettings = () => settingsOpen.set(false);

/**
 * Settings beside the session: a window owned by the main one, on its material with the app's title bar, titled with
 * the page shown and opening where it was left; or a dialog where there are no windows.
 */
const SettingsWindow = () =>
  hasWindows ? (
    <Window
      id="settings"
      title={settingsTitle()}
      parent="main"
      open={settingsOpen()}
      onOpenChange={({ open }) => !open && closeSettings()}
      defaultSize={{ width: 880, height: 640 }}
      // Never so narrow that its page list collapses to icons.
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

/** Notifies about a machine's sessions, and marks the ones that finish out of sight, while it is connected. */
const Watch = (props: { host: Host }) => (watchSessions(props.host), watchUnread(props.host), null);

/**
 * The desktop's main pane: an island inset on the window's base, its corners nested in the window's (on Windows it
 * meets the window's top right corner, where the caption buttons are: `title-bar.tsx`); in a narrow window edge to
 * edge, without inset, corners or border, as libadwaita's pane when its sidebar collapses, and so when Appearance
 * sets it flush (its color against the sidebar's sets them apart, no line); the plain pane in a terminal.
 */
const cornered = platform.os === "windows";
const inset = () => island && !narrow() && look().pane === "inset";
const pane = () =>
  inset()
    ? `mb-(--pane-inset) ${cornered ? "" : "mr-(--pane-inset)"} overflow-hidden rounded-(--radius-pane) ${cornered ? "rounded-tr-none" : ""} border border-line bg-background shadow-xs`
    : "bg-background";

/** The sidebar beside the main pane, its edge dragged to resize it, snapping shut and open again as VS Code's does. */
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
      <View class={`min-w-0 flex-1 ${pane()}`} style={{ marginTop: inset() ? paneTop() : 0 }}>
        <Workspace />
      </View>
    </View>
  );
}

/** The browser tab's title: the session shown (or Settings), after how many sessions wait on you. */
function tabTitle() {
  const waiting = waitingCount(hosts());
  const title = settingsOpen() ? "Settings" : (current()?.session.title ?? "Koi");
  return waiting ? `(${waiting}) ${title}` : title;
}

export function App() {
  // Desktops reopen the session shown last (`nav.ts`).
  reopenLastSession(hostNamed);
  return (
    // The window's base: the system's sidebar material where the window has one (macOS, Windows 11's Mica Alt), else
    // the theme's sidebar color; the sidebar sits on it and the main pane floats over it.
    <View class={`flex-1 ${phone ? "bg-background" : material ? "bg-transparent" : "bg-sidebar"}`}>
      <If when={platform.os === "web"}>
        <Head title={tabTitle()} />
      </If>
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
}
