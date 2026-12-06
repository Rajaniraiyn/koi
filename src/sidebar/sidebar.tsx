import { keymap, Scroll, signal, Text, View } from "nsh";
import { Toolbar } from "nsh/base";
import { Icon } from "nsh-icon";
import { MonitorSmartphone, Plus, PanelLeft, Settings, SquarePen } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { machineList, reconnectMachine } from "../sync/machines";
import { keys } from "../app/keys";
import { drawer, openSettings, pairingDialog, search, settingsOpen, toggleSidebar } from "../app/nav";
import { focusComposer } from "../app/focus";
import { Button, IconButton } from "../ui/button";
import { SearchField } from "../ui/input";
import { Shortcut } from "../ui/shortcut";
import { list, Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { TitleBar } from "../ui/title-bar";
import { keyboardDismissMode, phone, touch } from "../lib/platform";
import { connected } from "./machine";
import { matches, newSession } from "./model";
import { listed, MachineSection, SideEmpty } from "./rows";

const NoMatch = () => (
  <If when={!!search().trim() && !listed().some((host) => host.sessions().some(matches))}>
    <Text class="px-2 pt-4 text-sm text-faint">{`No sessions match “${search().trim()}”`}</Text>
  </If>
);

/** A pull on a touch screen reconnects the kept machines that are offline. */
const refreshing = signal(false);
async function refresh() {
  refreshing.set(true);
  await Promise.allSettled(machineList().filter((machine) => machine.kind !== "this" && !connected(machine.state)).map(reconnectMachine));
  refreshing.set(false);
}

export function Machines() {
  return (
    <Scroll
      class="flex-1"
      contentClass={`${list.inset} ${list.sections} pt-1 pb-3`}
      keyboardDismissMode={keyboardDismissMode}
      refreshing={refreshing()}
      onRefresh={touch && machineList().some((machine) => machine.kind !== "this") ? refresh : undefined}
    >
      <Each of={machineList()} key={(machine) => machine.id}>
        {(machine) => <MachineSection machine={machine()} />}
      </Each>
      <NoMatch />
      <If when={machineList().length === 0}>
        <SideEmpty
          icon={MonitorSmartphone}
          title="No machines yet"
          text="Add a machine running Koi to drive its agents from here."
          action={<Button variant="secondary" icon={Plus} label="Add a machine" onPress={() => pairingDialog.set("connect")} />}
        />
      </If>
    </Scroll>
  );
}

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

/** Has no fill of its own. `children` replace the machine list (previews). */
export function Sidebar(props: { floating?: boolean; children?: JSX.Element }) {
  return (
    <View class="flex-1">
      <TitleBar floating={props.floating}>
        <Text class={`flex-1 pl-2 font-semibold tracking-tight text-sidebar-foreground ${phone ? "text-xl" : "text-sm"}`}>Koi</Text>
        <Toolbar accessibilityLabel="Sidebar" class="items-center gap-0.5">
          <IconButton icon={SquarePen} label="New session" shortcut={keys.newSession} onPress={newSession} />
          {/* A phone closes its drawer from the page beside it, a swipe or Back. */}
          <If when={!phone}>
            <IconButton icon={PanelLeft} label={drawer() ? "Close sidebar" : "Hide sidebar"} shortcut={keys.sidebar} onPress={toggleSidebar} />
          </If>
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
              <Shortcut label={keymap.label(keys.settings)} />
            </If>
          }
        />
      </View>
    </View>
  );
}
