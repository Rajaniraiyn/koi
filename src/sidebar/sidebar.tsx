import { Scroll, signal, Text, View } from "nsh";
import { Toolbar } from "nsh/base";
import { Icon } from "../ui/glyph";
import type { JSX } from "nsh/jsx-runtime";
import { machineList, reconnectMachine } from "../app/machines";
import { keyOf, labelOf } from "../lib/keys";
import { openSettings, pairingDialog, search, settingsOpen } from "../app/nav";
import { drawer, pressSidebar } from "../ui/sidebar-layout";
import { glide } from "../ui/motion";
import { focusComposer } from "../lib/focus";
import { Button, IconButton } from "../ui/button";
import { SearchField } from "../ui/input";
import { Shortcut } from "../ui/shortcut";
import { list, Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { inactive, TitleBar } from "../ui/title-bar";
import { type } from "../ui/type";
import { coarse, hardwareKeyboard } from "../lib/input";
import { conventions } from "../lib/traits";
import { connected } from "./machine";
import { draftsByWorkspace, matches, newSession } from "./model";
import { listed, MachineSection, SideEmpty } from "./rows";
import { Archived, archivedByHost, archivedOpen } from "./archived";
import * as icon from "../ui/icon";

const NoMatch = () => (
  <If when={!!search().trim() && !listed().some((host) => host.sessions().some(matches) || draftsByWorkspace(host).size > 0)}>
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
      class="flex-1 bg-transparent"
      contentClass={`${list.inset} ${list.sections} pt-1 pb-3`}
      keyboardDismissMode={conventions.keyboardDismiss}
      refreshing={refreshing()}
      onRefresh={coarse() && machineList().some((machine) => machine.kind !== "this") ? refresh : undefined}
    >
      <Each of={machineList()} key={(machine) => machine.id}>
        {(machine) => <MachineSection machine={machine()} />}
      </Each>
      <NoMatch />
      <If when={machineList().length === 0}>
        <SideEmpty
          icon={icon.devices}
          title="No machines yet"
          text="Add a machine running Koi to drive its agents from here."
          action={<Button variant="secondary" icon={icon.add} label="Add a machine" onPress={() => pairingDialog.set("connect")} />}
        />
      </If>
    </Scroll>
  );
}

/** Whether the search field is open. At rest the sidebar's top is one line, its title and small icons; the search icon
 * opens the field, which closes again once it is empty and left (Escape, or the composer taking the keys). */
const searchOpen = signal(false);
const hasSessions = () => listed().some((host) => host.sessions().length);

function Search() {
  const close = () => {
    searchOpen.set(false);
    focusComposer();
  };
  return (
    <If when={searchOpen() || !!search()}>
      <View class={`${list.inset} pb-2`}>
        <SearchField value={search()} onChange={search.set} placeholder="Search sessions" onLeave={close} autoFocus />
      </View>
    </If>
  );
}

/** Has no fill of its own: beside the session it shows the window's, in the stacked layout's drawer the page's blur.
 * `children` replace the machine list (previews). */
export function Sidebar(props: { children?: JSX.Element }) {
  const dim = inactive("title");
  return (
    <View class="flex-1">
      <TitleBar>
        {/* Space axis: the drawer is a stacked page's header and takes the family's title size; the sidebar beside the
            content is a pane's and takes the label's. */}
        <Text class={`flex-1 pl-2 font-semibold tracking-tight text-sidebar-foreground ${drawer() ? type.title : type.label} ${dim()}`}>Koi</Text>
        <Toolbar accessibilityLabel="Sidebar" class="items-center gap-(--bar-gap)">
          <If when={hasSessions() && !searchOpen() && !search()}>
            {/* The field opens under the bar and the list glides down to make it room (the pointer's or the finger's change). */}
            <IconButton kind="bar" icon={icon.search} label="Search" onPress={() => glide(() => searchOpen.set(true))} />
          </If>
          <IconButton kind="bar" icon={icon.newChat} label="New session" shortcut={keyOf("koi::NewSession")} onPress={newSession} />
          {/* Docked beside the session it hides; the stacked layout's drawer closes by its swipe, Back, Escape or the page. */}
          <If when={!drawer()}>
            <IconButton kind="bar" icon={icon.sidebar} label="Hide sidebar" shortcut={keyOf("koi::ToggleSidebar")} onPress={pressSidebar} />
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
        <If when={archivedOpen()} else={<Machines />}>
          <Scroll class="flex-1 bg-transparent" keyboardDismissMode={conventions.keyboardDismiss}>
            <Archived />
          </Scroll>
        </If>
      )}
      <View class={`border-t-(length:--hairline) border-sidebar-border ${list.inset} py-2`}>
        {/* The way into the Archived view is there only while something is archived; the way back always is. The list
            above swaps at once: a glide would move no frame there (the footer stays put) and would only lay the other
            list out under a running layout animation. */}
        <If when={archivedOpen() || archivedByHost().length > 0}>
          <Row
            label={archivedOpen() ? "Sessions" : "Archived"}
            mark={<Icon icon={archivedOpen() ? icon.arrowLeft : icon.archive} size={iconSize.inline} class="text-muted-foreground" />}
            onPress={() => archivedOpen.update((open) => !open)}
            accessibilityLabel={archivedOpen() ? "Back to sessions" : "Archived sessions"}
          />
        </If>
        <Row
          label="Settings"
          mark={<Icon icon={icon.settings} size={iconSize.inline} class="text-muted-foreground" />}
          selected={settingsOpen()}
          onPress={() => openSettings()}
          accessibilityLabel="Settings"
          trailing={
            <If when={hardwareKeyboard() ? labelOf("koi::Settings") : undefined}>{(label) => <Shortcut label={label()} />}</If>
          }
        />
      </View>
    </View>
  );
}
