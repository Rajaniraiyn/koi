// The window content, laid out by the room it has (`stacked()`), never by the device. One stack holds the app's pages:
// the shell's page first, then Settings' pages where the OS opens no windows (`nav.ts`). The shell's page keeps one
// tree whatever the room, so turning a phone or narrowing a window keeps the conversation, its scroll and its draft:
// - side by side, the sidebar beside the main pane, resizable by its edge;
// - stacked, the main pane alone under a header with the sessions button, the sessions in a drawer over the stack.
// Settings is a window of its own where the OS opens windows. `app.tsx` owns the window and menus.
import { effect, Text, untracked, View } from "nsh";
import { NavPage, NavStack } from "nsh/base";
import { Head } from "nsh/web";
import { Window } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
// Side effect on purpose: address.ts exports nothing, it mirrors the shown page into the web URL fragment once loaded.
import "./address";
import { hostById, hosts } from "./machines";
import { requestComposerFocus } from "../lib/focus";
import { CommandPalette } from "./command-palette";
import { FolderPicker } from "./folder-picker";
import { Workspace } from "./workspace";
import { SessionPreview } from "./session-details";
import { closeSettings, pages, picking, reopenLastSession, type Route, settingsOpen, shownSession, watchUnread } from "./nav";
import { closeDrawer, dragSidebar, drawerOpen, nudgeSidebar, resetSidebar, sidebarDocked, sidebarLaidOut, sidebarWidth } from "../ui/sidebar-layout";
import { serveIntents } from "./intent";
import { watchSessions } from "./notify";
import { inputListeners } from "../lib/input";
import { conventions, groundClass, inPage, os, systemWindows, windowBackdrop } from "../lib/traits";
import { Sidebar } from "../sidebar/sidebar";
import { runSessionAction, sessionActions } from "../sidebar/actions";
import { draftTarget, newSession, targetName, targetOf } from "../sidebar/model";
import { systemMenu } from "../ui/menu";
import { shareAnchor } from "./share";
import { Settings, SettingsPage, settingsTitle } from "../settings/settings";
import { dockControls, toggleDock } from "../panels";
import { waitingCount } from "./presence";
import { ConnectDialog, PairingCodeDialog } from "./pairing";
import { SignInSheet } from "./sign-in";
import { Header, systemHeader } from "../ui/header";
import { ResizeHandle } from "../ui/resize-handle";
import { gap, headerHeight, hiddenTitleBar, islands } from "../ui/title-bar";
import { Toasts } from "../ui/toast";
import { IconButton } from "../ui/button";
import { DrawerMenu } from "../ui/icons";
import { ownWidths, stacked } from "../ui/space";
import { type DrawerSwipe, SessionsDrawer } from "./sessions-drawer";
import { TimesShown } from "../ui/time";
import "./theme";
import * as icon from "../ui/icon";

const openDrawer = () => drawerOpen.set(true);

/** The window's base: the system's sidebar material where there is one, else the theme's sidebar color; stacked, the
 * page's. The shell's page wears it too, since a page is opaque where the OS draws pages (Android's is the system
 * theme's white). */
const windowBase = () => (stacked() ? "bg-background" : groundClass);

/** New session from the stacked header: the draft, with the keyboard up. */
function newPrompt() {
  newSession();
  requestComposerFocus();
}

/** Under the stacked header's title: `folder · machine`, or that the machine is offline. */
function subtitle() {
  const here = shownSession();
  const target = here ? targetOf(here.host, here.session) : draftTarget();
  if (!target) return undefined;
  if (target.host.connected?.() === false) return `${target.host.name} · offline`;
  return `${targetName(target)} · ${target.host.name}`;
}

/**
 * The sidebar beside the main pane (side by side) and its edge. Its frame stays, as wide as the sidebar or none, so
 * showing and hiding it is one frame changing (`pressSidebar` glides it); its content keeps its own width inside,
 * clipped while the frame moves. A terminal's sidebar has no island beside it to set it apart: a divider does.
 */
export function SidebarSide(props: { children: JSX.Element }) {
  let drag: ReturnType<typeof dragSidebar> | undefined;
  return (
    <>
      <View class={`overflow-hidden ${sidebarDocked() ? "terminal:border-r terminal:border-sidebar-border" : ""}`} style={{ width: sidebarDocked() ? sidebarWidth() : 0 }}>
        <View class={`flex-1 ${sidebarLaidOut() ? "" : "hidden"}`} style={{ width: sidebarWidth() }}>
          {/* Hidden, its rows' times wait: they read the time afresh as it slides in. */}
          <TimesShown.Provider value={sidebarLaidOut}>{props.children}</TimesShown.Provider>
        </View>
      </View>
      <ResizeHandle label="Resize the sidebar" width={sidebarDocked() ? gap() / 2 : gap()} top={headerHeight()} onStart={() => (drag = dragSidebar())} onMove={(dx) => drag?.move(dx)} onEnd={() => drag?.end()} onReset={resetSidebar} onStep={nudgeSidebar} />
    </>
  );
}

/** The panels page is up over the conversation (stacked). */
const panelsUp = () => dockControls()?.shown("right") ?? false;

/**
 * Stacked, the sessions, the conversation and its panels lie left to right, and one side shows at a time: the drawer
 * coming out takes the panels' page away, and the page coming up shuts the drawer. Otherwise the one opened last would
 * open under the other, out of sight (Mod+B over the page), until the window widened.
 */
function oneSideAtATime() {
  effect(() => {
    if (drawerOpen()) untracked(() => dockControls()?.shown("right") && dockControls()?.hide("right"));
  });
  effect(() => {
    if (panelsUp()) untracked(closeDrawer);
  });
}

/**
 * The shell's page. Stacked, it has a header (the system's on iOS and Android) with the sessions drawer, the session's
 * title and New session, and the conversation answers the drawer's swipe. Side by side it has none: the sidebar and
 * the main pane's own bar are its chrome, clear of the safe area (a phone on its side keeps the notch out).
 */
function Home(props: { swipe: DrawerSwipe }) {
  const title = () => shownSession()?.session.title ?? "New session";
  const sessions = () => <IconButton kind="bar" icon={DrawerMenu} label="Sessions" onPress={openDrawer} />;
  const showPanels = () => toggleDock("right");
  const right = () => (
    <View class="flex-row items-center gap-(--bar-gap)">
      <If when={dockControls()}>
        <IconButton kind="bar" icon={icon.panelRight} label="Panels" onPress={showPanels} />
      </If>
      <IconButton kind="bar" icon={icon.newChat} label="New session" onPress={newPrompt} />
    </View>
  );
  // The title opens the session's details for every input (`SessionPreview`): a card for a pointer, the bottom sheet
  // for a finger in this compact room; the new session's draft has none to show.
  const reveal = (trigger: () => JSX.Element) => (
    <If when={shownSession()} else={trigger()}>
      {(here) => <SessionPreview host={here().host} session={here().session} title={title()} trigger={<View testID="stacked-title" class="min-w-0">{trigger()}</View>} class="min-w-0 shrink" />}
    </If>
  );
  const titleView = () => reveal(() => (
    <View ref={shareAnchor()} class={conventions.titleAlign === "center" ? "items-center" : "items-start"}>
      <Text class="line-clamp-1 text-base font-semibold text-foreground">{title()}</Text>
      <If when={subtitle()}>{(text) => <Text class="line-clamp-1 text-xs text-muted-foreground">{text()}</Text>}</If>
    </View>
  ));
  const rightItems = () => {
    const here = shownSession();
    return [
      { key: "new", symbol: "square.and.pencil", label: "New session", onPress: newPrompt },
      ...(dockControls() ? [{ key: "panels", symbol: "sidebar.right", label: "Panels", onPress: showPanels }] : []),
      // The session's actions but New session, which the bar has.
      ...(here ? [{ key: "actions", symbol: "ellipsis", label: "Session actions", menu: systemMenu(sessionActions.filter((action) => action.id !== "new"), (id) => void runSessionAction(here.host, here.session, id)) }] : []),
    ];
  };
  return (
    <NavPage
      title={title()}
      headerVisible={stacked()}
      headerTitle={stacked() ? titleView() : undefined}
      headerLeft={stacked() ? sessions() : undefined}
      headerRight={stacked() ? right() : undefined}
      {...systemHeader}
      class={windowBase()}
      contentBackground={!clearHome()}
      ios={{ headerLeftSymbol: "line.2.horizontal", headerRightItems: rightItems() }}
      header={stacked() ? <Header title={title()} left={sessions()} right={right()} reveal={reveal} /> : undefined}
    >
      <HomeBody swipe={props.swipe} />
    </NavPage>
  );
}

/** The shell's page under its header: the sidebar beside the main pane, or the main pane alone (stacked). */
function HomeBody(props: { swipe: DrawerSwipe }) {
  return (
    <View class={`flex-1 flex-row pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] ${stacked() ? "" : "pt-[env(safe-area-inset-top)]"}`}>
      <If when={!stacked()}>
        <SidebarSide>
          <Sidebar />
        </SidebarSide>
      </If>
      {/* The same view stacked or side by side, so the session in it stays mounted as the room changes. */}
      {/* Beside islands the ground round them is the window's to drag, as the band is; the islands' content never is
          (`island`), and what takes presses inside the ground (tabs, buttons, handles) keeps them. */}
      <View testID="main-pane" {...props.swipe} desktop={{ windowDrag: islands() }} class="min-w-0 flex-1">
        <Workspace />
      </View>
    </View>
  );
}

/**
 * Whether the shell's page leaves out the stack's page color, so the window's material shows through it: side by side on
 * Windows (nsh#4850), where the stack only ever holds this page (Settings is a window) and nothing slides over it.
 * Stacked, the page keeps it for pages that push over it.
 */
const clearHome = () => os === "windows" && systemWindows && !stacked();

function Page(props: { route: Route; swipe: DrawerSwipe }) {
  const route = props.route;
  switch (route.name) {
    case "home":
      return <Home swipe={props.swipe} />;
    case "settings":
      return <SettingsPage section={route.section} />;
  }
}

/** Settings' window size: it opens at `opens`, and shrinks to a page's list and `least` high. */
const settingsSize = { opens: { width: 880, height: 640 }, least: 420 };

/**
 * Settings' window, owned by the main one, where the OS opens windows: nsh's `dialog` kind, so each OS gives it what
 * its settings windows have (a close button only, no taskbar entry of its own, above its owner). Escape is Koi's
 * (`settings.tsx` `Panes`): in a text field it leaves the field first, where the platform's would close the window.
 */
const SettingsWindow = () => (
  <Window
    id="settings"
    kind="dialog"
    closeOnEscape={false}
    title={settingsTitle()}
    parent="main"
    open={settingsOpen()}
    onOpenChange={({ open }) => !open && closeSettings()}
    defaultSize={settingsSize.opens}
    minSize={{ width: ownWidths.settingsList, height: settingsSize.least }}
    defaultPosition="parentCenter"
    restoreBounds={conventions.dialogRemembers}
    titleBar={hiddenTitleBar()}
    backdrop={windowBackdrop}
  >
    <Settings />
  </Window>
);

/** Notifies about a machine's sessions and marks the ones that finish out of sight, while mounted. */
const Watch = (props: { host: Host }) => (watchSessions(props.host), watchUnread(props.host), null);

/** The browser tab's title: the session shown (or Settings), prefixed by the waiting count. */
function tabTitle() {
  const waiting = waitingCount(hosts());
  const title = settingsOpen() ? "Settings" : (shownSession()?.session.title ?? "Koi");
  return waiting ? `(${waiting}) ${title}` : title;
}

export function App() {
  reopenLastSession(hostById);
  serveIntents(hostById);
  oneSideAtATime();
  return (
    // The window's base. It hears every press, mouse move and key, so sizes, hover and hints follow the input in use
    // (lib/input).
    <View {...inputListeners} class={`flex-1 ${windowBase()}`}>
      <If when={inPage}>
        <Head title={tabTitle()} />
      </If>
      <Each of={hosts()}>{(host) => <Watch host={host()} />}</Each>
      <SessionsDrawer drawer={<Sidebar />} covered={panelsUp}>
        {(swipe) => (
          <NavStack state={pages} class="flex-1">
            {(route) => <Page route={route} swipe={swipe} />}
          </NavStack>
        )}
      </SessionsDrawer>
      <If when={picking()}>{(host) => <FolderPicker host={host()} onClose={() => picking.set(undefined)} onChoose={(path) => host().addWorkspace(path)} />}</If>
      <PairingCodeDialog />
      <ConnectDialog />
      <SignInSheet />
      <CommandPalette />
      <If when={systemWindows}>
        <SettingsWindow />
      </If>
      <Toasts />
    </View>
  );
}
