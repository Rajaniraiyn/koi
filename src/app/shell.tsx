// The window content, laid out by the room it has (`stacked()`), never by the device. One stack holds the app's pages
// (`nav.ts`), and the session's page, with the conversation in it, is the same page whatever the room, so turning a phone
// or narrowing a window never builds the conversation again (a built view cannot move between a stack's pages, so the
// page that holds the heavy view is the one that stays; the sidebar, a virtualized list, is built where the room puts it):
// - side by side, the stack is the session's page alone: the sidebar beside the main pane, resizable by its edge;
// - stacked, the root page is the sessions list alone and the session is pushed on it, under a header with the sessions
//   button: the platform's push, and its swipe back (UIKit's interactive pop, Android's predictive back) reveals the list.
// Settings' pages go over either, where the OS opens no windows.
// Settings is a window of its own where the OS opens windows. `app.tsx` owns the window and menus.
import { cleanup, effect, keymap, Text, View } from "nsh";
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
import { closeSettings, pages, picking, quick, reopenLastSession, type Route, sessionsUp, settingsOpen, showSession, showSessions, shownSession, watchUnread } from "./nav";
import { dragSidebar, nudgeSidebar, resetSidebar, sidebarDocked, sidebarLaidOut, sidebarWidth } from "../ui/sidebar-layout";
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
import { dockControls, togglePanels } from "../panels";
import { PanelsPage } from "../panels/phone";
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
import { SessionReveal } from "./sessions-reveal";
import { TimesShown } from "../ui/time";
import "./theme";
import * as icon from "../ui/icon";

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
 * The sidebar: beside the main pane in the session's page (side by side), its frame as wide as the sidebar or none, so
 * showing and hiding it is one frame changing (`pressSidebar` glides it) and its content keeps its own width inside,
 * clipped while the frame moves; or the whole root page (stacked), the sessions list the session is pushed on. A
 * terminal's sidebar has no island beside it
 * to set it apart: a divider does.
 */
export function SidebarSide(props: { children: JSX.Element }) {
  let drag: ReturnType<typeof dragSidebar> | undefined;
  return (
    <>
      <View
        testID={stacked() ? "sessions-page" : undefined}
        accessibilityState={stacked() ? { expanded: sessionsUp() } : undefined}
        class={`overflow-hidden ${stacked() ? "flex-1" : ""} ${sidebarDocked() ? "terminal:border-r terminal:border-sidebar-border" : ""}`}
        style={stacked() ? undefined : { width: sidebarDocked() ? sidebarWidth() : 0 }}
      >
        <View class={`flex-1 ${sidebarLaidOut() ? "" : "hidden"}`} style={{ width: stacked() ? undefined : sidebarWidth() }}>
          {/* Hidden, its rows' times wait: they read the time afresh as it slides in. */}
          <TimesShown.Provider value={sidebarLaidOut}>{props.children}</TimesShown.Provider>
        </View>
      </View>
      <If when={!stacked()}>
        <ResizeHandle label="Resize the sidebar" width={sidebarDocked() ? gap() / 2 : gap()} top={headerHeight()} onStart={() => (drag = dragSidebar())} onMove={(dx) => drag?.move(dx)} onEnd={() => drag?.end()} onReset={resetSidebar} onStep={nudgeSidebar} />
      </If>
    </>
  );
}

/**
 * Stacked, the sessions, the conversation and its panels lie left to right in the stack, one page on top: the list
 * coming up pops the panels' page with the session (`showSessions`), and Escape over the list, a key's change, brings
 * the session back at once, nothing a key does waits on motion.
 */
function escapeToSession() {
  effect(() => {
    if (sessionsUp()) cleanup(keymap.bind("escape", () => showSession(true), { when: "always" }));
  });
}

/** The conversation under its pane's own bar: the main pane, the same view side by side and stacked. Beside islands the
 * ground round it is the window's to drag, as the band is; the islands' content never is (`island`), and what takes
 * presses inside the ground (tabs, buttons, handles) keeps them. */
const MainPane = () => (
  <View testID="main-pane" desktop={{ windowDrag: islands() }} class="min-w-0 flex-1">
    <Workspace />
  </View>
);

/**
 * The session's page, stacked: pushed on the sessions list, which its swipe back (the system's) reveals. It has a header
 * (the system's on iOS and Android) with the sessions button, the session's title and New session; the swipe back and
 * the sessions button are the platform's pop, and the page goes soft as the list comes (`SessionReveal`). One constant
 * route: choosing another session from the list or the palette is `shown.set(id)`, nothing pushed.
 */
function SessionPage() {
  const title = () => shownSession()?.session.title ?? "New session";
  const sessions = () => <IconButton kind="bar" icon={DrawerMenu} label="Sessions" onPress={() => showSessions()} />;
  const showPanels = () => togglePanels();
  const right = () => (
    <View class="flex-row items-center gap-(--bar-gap)">
      <If when={dockControls()?.page}>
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
      ...(dockControls()?.page ? [{ key: "panels", symbol: "sidebar.right", label: "Panels", onPress: showPanels }] : []),
      // The session's actions but New session, which the bar has.
      ...(here ? [{ key: "actions", symbol: "ellipsis", label: "Session actions", menu: systemMenu(sessionActions.filter((action) => action.id !== "new"), (id) => void runSessionAction(here.host, here.session, id)) }] : []),
    ];
  };
  return (
    <NavPage
      title={title()}
      headerVisible={stacked()}
      headerTitle={titleView()}
      headerLeft={sessions()}
      headerRight={right()}
      // The sessions button is the way back, so the system's back button stays out (the swipe back is the stack's).
      headerBackVisible={false}
      // A key's change (Mod+B, Escape) lands at once.
      animation={quick() ? "none" : "default"}
      {...systemHeader}
      class={windowBase()}
      contentBackground={!clearHome()}
      ios={{ headerLeftSymbol: "line.2.horizontal", headerRightItems: rightItems() }}
      header={stacked() ? <Header title={title()} left={sessions()} right={right()} reveal={reveal} /> : undefined}
    >
      <View class={`flex-1 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] ${stacked() ? "" : "flex-row pt-[env(safe-area-inset-top)]"}`}>
        {/* Side by side the sidebar is beside the conversation, in this page: the room decides whether it is there. */}
        <If when={!stacked()}>
          <SidebarSide>
            <Sidebar />
          </SidebarSide>
        </If>
        <MainPane />
        {/* Only a pop reveals the list (stacked): side by side its blur layers would be bound to the window's width for nothing. */}
        <If when={stacked()}>
          <SessionReveal />
        </If>
      </View>
    </NavPage>
  );
}

/**
 * The root page, stacked only: the sessions list, the sidebar alone, headerless (the sidebar has its bar), that the
 * session is pushed on. Side by side the sidebar is in the session's page, beside the conversation.
 */
function HomePage() {
  return (
    <NavPage title="Koi" headerVisible={false} {...systemHeader} class={windowBase()}>
      <View class="flex-1 flex-row pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] pb-[env(safe-area-inset-bottom)]">
        <If when={stacked()}>
          <SidebarSide>
            <Sidebar />
          </SidebarSide>
        </If>
      </View>
    </NavPage>
  );
}

/**
 * Whether the session's page leaves out the stack's page color, so the window's material shows through it: side by side
 * on Windows (nsh#4850), where the stack only ever holds this page (Settings is a window) and nothing slides over it.
 * Stacked, the page keeps it for pages that push over it.
 */
const clearHome = () => os === "windows" && systemWindows && !stacked();

function Page(props: { route: Route }) {
  const route = props.route;
  switch (route.name) {
    case "home":
      return <HomePage />;
    case "session":
      return <SessionPage />;
    case "panels":
      return <PanelsPage />;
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
  escapeToSession();
  return (
    // The window's base. It hears every press, mouse move and key, so sizes, hover and hints follow the input in use
    // (lib/input).
    <View {...inputListeners} class={`flex-1 ${windowBase()}`}>
      <If when={inPage}>
        <Head title={tabTitle()} />
      </If>
      <Each of={hosts()}>{(host) => <Watch host={host()} />}</Each>
      <NavStack state={pages} class="flex-1">
        {(route) => <Page route={route} />}
      </NavStack>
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
