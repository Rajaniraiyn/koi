// The sidebar: each machine, its workspaces and their sessions (`rows.tsx`),
// on one list geometry (`ui/row.tsx`). Its title bar row carries the app's
// name and its actions, beside macOS's traffic lights; a search field narrows
// the sessions by title once there are sessions to narrow (Escape clears it,
// and again hands the focus back to the composer); Settings is at its foot.
// On touch screens a pull reconnects the paired machines that are offline.
import { keymap, Scroll, signal, Text, View } from "nsh";
import { Toolbar } from "nsh/base";
import { Icon } from "nsh-icon";
import { Link, MonitorSmartphone, PanelLeft, Settings, SquarePen } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { local, machines, reconnect } from "../sync/machines";
import { keys } from "../app/keys";
import { drawer, openSettings, pairingDialog, search, toggleSidebar } from "../app/nav";
import { focusComposer } from "../app/focus";
import { settingsOpen } from "../settings/preferences";
import { Button, IconButton } from "../ui/button";
import { SearchField } from "../ui/input";
import { list, Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { TitleBar } from "../ui/title-bar";
import { keyboardDismissMode, touch } from "../lib/platform";
import { forgetMachine } from "./actions";
import { matches, newSession } from "./model";
import { listed, MachineSection, PendingMachine, SideEmpty } from "./rows";

/** While a search finds nothing on any machine listed, it says so. */
const NoMatch = () => (
  <If when={!!search().trim() && !listed().some((host) => host.sessions().some(matches))}>
    <Text class="px-2 pt-4 text-sm text-faint">{`No sessions match “${search().trim()}”`}</Text>
  </If>
);

/** A pull on a touch screen reconnects the paired machines that are offline (the sessions of those connected are live already). */
const refreshing = signal(false);
async function refresh() {
  refreshing.set(true);
  await Promise.allSettled(machines().filter((machine) => !machine.host || machine.host.connected?.() === false).map((machine) => reconnect(machine.address)));
  refreshing.set(false);
}

/** Every machine's section: this one's, then each paired one's, connected or on its way; the empty state without any. */
export function Machines() {
  return (
    <Scroll
      class="flex-1"
      contentClass={`${list.inset} ${list.sections} pt-1 pb-3`}
      keyboardDismissMode={keyboardDismissMode}
      refreshing={refreshing()}
      onRefresh={touch && machines().length ? refresh : undefined}
    >
      <If when={local}>{(host) => <MachineSection host={host()} />}</If>
      <Each of={machines()}>
        {(machine) => (
          <If when={machine().host} else={<PendingMachine machine={machine()} onForget={() => void forgetMachine(machine().address)} />}>
            {(host) => <MachineSection host={host()} onForget={() => void forgetMachine(machine().address, host().name)} />}
          </If>
        )}
      </Each>
      <NoMatch />
      <If when={!local && machines().length === 0}>
        <SideEmpty
          icon={MonitorSmartphone}
          title="No machines yet"
          text="Pair with a desktop running Koi to drive its agents from here."
          action={<Button variant="secondary" icon={Link} label="Connect to a machine" onPress={() => pairingDialog.set("connect")} />}
        />
      </If>
    </Scroll>
  );
}

/** The search field: there once a listed machine has sessions (or while it holds a search). */
function Search() {
  const any = () => !!search() || listed().some((host) => host.sessions().length);
  return (
    <If when={any()}>
      <View class={`${list.inset} pb-2`}>
        <SearchField value={search()} onChange={search.set} placeholder="Search sessions" onLeave={focusComposer} />
      </View>
    </If>
  );
}

/**
 * The sidebar: its title bar row, the search field, the workspaces and their sessions, and Settings at its foot. It
 * has no fill of its own: it sits on the window's base (the system's sidebar material, or the theme's sidebar color),
 * or on the drawer's (`floating`: its row is the main pane's, level with it). `children` lists in place of every
 * machine (a preview's one).
 */
export function Sidebar(props: { floating?: boolean; children?: JSX.Element }) {
  return (
    <View class="flex-1">
      <TitleBar floating={props.floating}>
        <Text class="flex-1 pl-2 text-sm font-semibold tracking-tight text-sidebar-foreground">Koi</Text>
        <Toolbar accessibilityLabel="Sidebar" class="items-center gap-0.5">
          <IconButton icon={SquarePen} label="New session" shortcut={keys.newSession} onPress={newSession} />
          <IconButton icon={PanelLeft} label={drawer() ? "Close sidebar" : "Hide sidebar"} shortcut={keys.sidebar} onPress={toggleSidebar} />
        </Toolbar>
      </TitleBar>
      <Search />
      {props.children ? (
        <>
          {props.children}
          <View class={list.inset}>
            <NoMatch />
          </View>
        </>
      ) : (
        <Machines />
      )}
      <View class={`border-t border-sidebar-border ${list.inset} py-2`}>
        <Row
          label="Settings"
          mark={<Icon icon={Settings} size={iconSize.base} class="text-muted-foreground" />}
          selected={settingsOpen()}
          onPress={() => openSettings()}
          accessibilityLabel="Settings"
          trailing={
            <If when={!touch}>
              <Text class="text-xs text-faint">{keymap.label(keys.settings)}</Text>
            </If>
          }
        />
      </View>
    </View>
  );
}

/** @deprecated phase 2: `MachineSection` from ./rows. */
export const Machine = MachineSection;
/** @deprecated phase 2: from ./model. */
export { addWorkspace, addWorkspaceOn, chooseTarget, draftTarget, folderName, newSession, recentWorkspace, type SessionState, startIn, startScratch, stateLabels, stateOf, type Target } from "./model";
/** @deprecated phase 2: from ./actions. */
export { copyPath, deleteSession, forgetMachine, runSessionAction, sessionActions } from "./actions";
/** @deprecated phase 2: from ./state-mark. */
export { StateMark } from "./state-mark";
