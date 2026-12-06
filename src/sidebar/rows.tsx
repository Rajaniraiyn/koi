// The sidebar's sections and rows, composed from the list's `Row`
// (`ui/row.tsx`), so every line shares one height, inset, radius and column
// grid: a machine (its heading only when there are several), its workspaces
// (a heading over their latest sessions, as T3 Code groups threads by project),
// and their sessions. A row's other actions are in its context menu
// (right-click, or a long press on touch); a session's row also swipes to
// delete on touch screens.
import { cleanup, signal, Text, View } from "nsh";
import { Icon } from "nsh-icon";
import { Folder, FolderOpen, FolderPlus, MessageSquareDashed, SquarePen, Trash2 } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { type Host, scratchPath, type SessionInfo } from "../host";
import { draftOf } from "../composer/drafts";
import type { MachineEntry } from "../sync/machine";
import { isCollapsed, isOpen, openSession, placeKey, search, toggleCollapsed } from "../app/nav";
import { ago, fullTime } from "../ui/age";
import { Button, IconButton, Tip } from "../ui/button";
import { ContextMenu } from "../ui/menu";
import { list, Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { revealed } from "../ui/states";
import { SwipeRow } from "../ui/swipe-row";
import { askForget, deleteSession, machineActions, runSessionAction, runWorkspaceAction, sessionActions, workspaceActions } from "./actions";
import { addWorkspaceOn, drafting, folderName, severalMachines, sessionsIn, startIn, stateOf, urgency } from "./model";
import { act, actionFor, connected, kinds } from "./machine";
import { StateMark } from "./state-mark";

/** Sessions a workspace lists before "Show more". */
const shownAtFirst = 6;

/** The machines the sidebar lists now: what "No sessions match" looks through. */
export const listed = signal<Host[]>([]);

/** An empty state in the list: an icon, what is missing and what to do. */
export function SideEmpty(props: { icon: string; title: string; text: string; action?: JSX.Element }) {
  return (
    <View class={`items-start gap-1 ${list.radius} border border-dashed border-sidebar-border p-3`}>
      <Icon icon={props.icon} size={iconSize.base} class="text-faint" />
      <Text class="pt-1 text-sm font-medium text-sidebar-foreground">{props.title}</Text>
      <Text class="text-sm text-muted-foreground">{props.text}</Text>
      <If when={props.action}>
        <View class="pt-2">{props.action}</View>
      </If>
    </View>
  );
}

/** A machine's heading, shown only when there are several (or it is not connected): its context menu forgets a kept one. */
function MachineHeading(props: { machine: MachineEntry; action?: JSX.Element }) {
  return (
    <ContextMenu items={props.machine.kind === "this" ? [] : machineActions} onSelect={() => void askForget(props.machine)}>
      <Row kind="section" label={props.machine.name} mark={<Icon icon={kinds[props.machine.kind].icon} size={iconSize.small} class="text-faint" />} action={props.action} />
    </ContextMenu>
  );
}

/** What a machine not connected says, in the status table's words, and its press (reconnect, pair again, sign in) when it has one. */
function StatusRow(props: { machine: MachineEntry }) {
  const status = () => actionFor(props.machine.state);
  return (
    <Row
      label={status().text}
      tone="faint"
      mark={
        <If when={status().action} else={<Spinner size={iconSize.small} class="text-faint" />}>
          {(action) => <Icon icon={action().icon} size={iconSize.small} class="text-faint" />}
        </If>
      }
      onPress={status().action ? () => act(props.machine) : undefined}
      accessibilityLabel={status().action ? `${status().action?.label} (${props.machine.name})` : undefined}
    />
  );
}

/**
 * A machine: its heading when there are several (or it is not connected), its status line when it is not connected,
 * and, once its host is reached, its workspaces and their sessions.
 */
export function MachineSection(props: { machine: MachineEntry }) {
  const reached = () => connected(props.machine.state);
  return (
    <View class={list.groups}>
      <If when={severalMachines() || !reached()}>
        <MachineHeading
          machine={props.machine}
          action={
            <If when={props.machine.state.host}>
              {(host) => <IconButton small icon={FolderPlus} label={`Add a workspace on ${host().name}`} onPress={() => addWorkspaceOn(host())} />}
            </If>
          }
        />
      </If>
      <If when={!reached()}>
        <StatusRow machine={props.machine} />
      </If>
      <If when={props.machine.state.host}>{(host) => <Workspaces host={host()} />}</If>
    </View>
  );
}

/** A reached machine's workspaces (and its no-workspace folder), or the empty state of a first run. */
function Workspaces(props: { host: Host }) {
  const host = props.host;
  const scratch = scratchPath(host.home);
  const hasScratch = () => host.sessions().some((session) => session.workspace === scratch);
  const offline = () => host.connected?.() === false;
  listed.update((all) => [...all, host]);
  cleanup(() => listed.update((all) => all.filter((each) => each !== host)));
  return (
    <>
      <Each of={host.workspaces()}>{(path) => <WorkspaceGroup host={host} path={path()} />}</Each>
      <If when={hasScratch()}>
        <WorkspaceGroup host={host} path={scratch} scratch />
      </If>
      {/* A first run: the machine is there, nothing to list on it yet. */}
      <If when={!offline() && !host.workspaces().length && !hasScratch() && !search().trim()}>
        <SideEmpty
          icon={FolderPlus}
          title="No workspaces yet"
          text={`Add a folder${severalMachines() ? ` on ${host.name}` : ""} to start sessions in it.`}
          // One machine: the main pane's welcome already offers it; several: this machine's own.
          action={severalMachines() ? <Button variant="secondary" icon={FolderPlus} label="Add workspace…" accessibilityLabel={`Add workspace on ${host.name}`} onPress={() => addWorkspaceOn(host)} /> : undefined}
        />
      </If>
    </>
  );
}

/**
 * A workspace: a heading over its latest sessions (T3 Code's project, noop's section heading), on the rows' grid: its
 * folder in the mark column, its name on the titles' line. Pressed, it folds them away (folded, it shows their most
 * urgent state and how many there are); its New session shows under the pointer, and always on touch screens. It is
 * selected while the draft shown sends there.
 */
function WorkspaceGroup(props: { host: Host; path: string; scratch?: boolean }) {
  const host = props.host;
  const name = props.scratch ? "No workspace" : folderName(props.path);
  const key = placeKey(host, props.path);
  const searching = () => !!search().trim();
  const open = () => searching() || !isCollapsed(key);
  const all = signal(false);
  const sessions = () => sessionsIn(host, props.path);
  const visible = () => (all() || searching() ? sessions() : sessions().slice(0, shownAtFirst));
  const folded = () => (open() ? "idle" : (urgency.find((state) => sessions().some((session) => stateOf(host, session) === state)) ?? "idle"));
  const start = () => startIn({ host, path: props.path, scratch: props.scratch });
  return (
    <If when={!searching() || sessions().length}>
      <View>
        <ContextMenu items={workspaceActions(props.scratch)} onSelect={(id) => void runWorkspaceAction(host, props.path, id, props.scratch)}>
          <Row
            kind="group"
            label={name}
            mark={<Icon icon={props.scratch ? MessageSquareDashed : open() ? FolderOpen : Folder} size={iconSize.small} class="text-faint" />}
            selected={drafting(host, props.path)}
            expanded={open()}
            onPress={() => toggleCollapsed(key)}
            accessibilityLabel={open() ? `Collapse ${name}` : `Expand ${name}`}
            trailing={
              <>
                <If when={folded() !== "idle"}>
                  <StateMark state={folded()} />
                </If>
                <If when={!open() && sessions().length}>
                  <Text class="text-xs text-faint tabular-nums">{String(sessions().length)}</Text>
                </If>
              </>
            }
            action={<IconButton small icon={SquarePen} label={props.scratch ? "New session without a workspace" : `New session in ${name}`} onPress={start} class={revealed} />}
          />
        </ContextMenu>
        <If when={open()}>
          <Each of={visible()} key={(session) => session.id}>
            {(session) => <SessionRow host={host} session={session} />}
          </Each>
          <If when={!searching() && sessions().length > shownAtFirst}>
            <Row label={all() ? "Show less" : `Show ${sessions().length - shownAtFirst} more`} tone="faint" onPress={() => all.set(!all())} />
          </If>
        </If>
      </View>
    </If>
  );
}

/**
 * A session's row: its state's mark (or a pencil for an unsent draft), its title (or that draft's first line while it
 * has none) and its age. The mark's shape tells its state (`state-mark.tsx`), so the title keeps the row's room.
 */
function SessionRow(props: { host: Host; session: () => SessionInfo }) {
  const host = props.host;
  const session = props.session;
  const draft = () => draftOf(host, session().id).split("\n")[0]?.trim() ?? "";
  const untitled = () => session().title === "New session";
  const state = () => stateOf(host, session());
  return (
    <ContextMenu items={sessionActions} onSelect={(id, anchor) => void runSessionAction(host, session(), id, anchor)}>
      <SwipeRow label="Delete" icon={Trash2} onAction={() => void deleteSession(host, session())}>
        <Row
          label={untitled() && draft() ? draft() : session().title}
          tone={untitled() ? "faint" : state() === "unread" ? "strong" : undefined}
          selected={isOpen(host, session().id)}
          onPress={() => openSession(host, session().id)}
          mark={
            <If when={state() !== "idle"} else={<If when={draft()}><Icon icon={SquarePen} size={iconSize.tiny} label="Draft" class="text-faint" /></If>}>
              <StateMark state={state()} />
            </If>
          }
          trailing={
            <If when={ago(session().updated)}>
              {(age) => (
                <View tooltip={<Tip label={fullTime(session().updated)} />}>
                  <Text class="text-xs text-faint tabular-nums">{age()}</Text>
                </View>
              )}
            </If>
          }
        />
      </SwipeRow>
    </ContextMenu>
  );
}
