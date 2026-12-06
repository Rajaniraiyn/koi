// The sidebar's sections and rows, composed from the list's `Row`
// (`ui/row.tsx`), so every line shares one height, inset, radius and column
// grid: a machine (its heading only when there are several), its workspaces
// (a heading over their latest sessions, as T3 Code groups threads by project),
// and their sessions. A row's other actions are in its context menu
// (right-click, or a long press on touch); a session's row also swipes to
// delete on touch screens.
import { cleanup, signal, Text, View } from "nsh";
import { Icon } from "nsh-icon";
import { Folder, FolderOpen, FolderPlus, Laptop, Link, MessageSquareDashed, RotateCw, Server, SquarePen, Trash2, WifiOff } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { type Host, scratchPath, type SessionInfo } from "../host";
import { draftOf } from "../composer/drafts";
import { local, type Machine as Paired, pairAgain, reconnect, servingMachine, webStatus } from "../sync/machines";
import { isCollapsed, isOpen, openSession, placeKey, search, toggleCollapsed } from "../app/nav";
import { ago, fullTime } from "../ui/age";
import { Button, IconButton, Tip } from "../ui/button";
import { ContextMenu } from "../ui/menu";
import { list, Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { revealed } from "../ui/states";
import { SwipeRow } from "../ui/swipe-row";
import { deleteSession, machineActions, runSessionAction, runWorkspaceAction, sessionActions, workspaceActions } from "./actions";
import { addWorkspaceOn, drafting, folderName, severalMachines, sessionsIn, startIn, stateLabels, stateOf, urgency } from "./model";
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

/** A machine's heading, shown only when there are several (or it is offline): its context menu forgets a paired one. */
function MachineHeading(props: { title: string; icon: string; onForget?: () => void; action?: JSX.Element }) {
  return (
    <ContextMenu items={props.onForget ? machineActions : []} onSelect={() => props.onForget?.()}>
      <Row kind="section" label={props.title} mark={<Icon icon={props.icon} size={iconSize.small} class="text-faint" />} action={props.action} />
    </ContextMenu>
  );
}

/** A connected machine: its heading when there are several, its workspaces and its sessions without one. */
export function MachineSection(props: { host: Host; onForget?: () => void }) {
  const host = props.host;
  const scratch = scratchPath(host.home);
  const hasScratch = () => host.sessions().some((session) => session.workspace === scratch);
  const offline = () => host.connected?.() === false;
  listed.update((all) => [...all, host]);
  cleanup(() => listed.update((all) => all.filter((each) => each !== host)));
  return (
    <View class={list.groups}>
      <If when={severalMachines() || offline()}>
        <MachineHeading
          title={offline() ? `${host.name} · offline` : host.name}
          icon={offline() ? WifiOff : host === local ? Laptop : Server}
          onForget={props.onForget}
          action={<IconButton small icon={FolderPlus} label={`Add a workspace on ${host.name}`} onPress={() => addWorkspaceOn(host)} />}
        />
      </If>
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
    </View>
  );
}

/** What a paired machine not connected yet offers: connecting, a press to reconnect, or (it forgot this device) to pair again. */
function PendingRow(props: { machine: Paired }) {
  const address = props.machine.address;
  return (
    <If when={!props.machine.unpaired} else={<Row label="Not paired · Pair again" tone="faint" mark={<Icon icon={Link} size={iconSize.small} class="text-faint" />} onPress={() => pairAgain(address)} accessibilityLabel={`Pair again with ${address}`} />}>
      <If when={props.machine.error || servingMachine} else={<Row label="Connecting…" tone="faint" mark={<Spinner size={iconSize.small} class="text-faint" />} />}>
        <Row
          label={servingMachine ? webStatus() : "Offline · Reconnect"}
          tone="faint"
          mark={<Icon icon={RotateCw} size={iconSize.small} class="text-faint" />}
          onPress={() => reconnect(address).catch(() => {})}
          accessibilityLabel={`Reconnect to ${address}`}
        />
      </If>
    </If>
  );
}

/** A paired machine not connected yet: its address over what it offers. */
export function PendingMachine(props: { machine: Paired; onForget: () => void }) {
  return (
    <View class={list.groups}>
      <MachineHeading title={props.machine.address} icon={props.machine.error ? WifiOff : Server} onForget={props.onForget} />
      <PendingRow machine={props.machine} />
    </View>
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
 * has none) and its age; waiting on an approval, it says so in the warn color in place of the age.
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
            <If
              when={state() === "approval"}
              else={
                <If when={ago(session().updated)}>
                  {(age) => (
                    <View tooltip={<Tip label={fullTime(session().updated)} />}>
                      <Text class="text-xs text-faint tabular-nums">{age()}</Text>
                    </View>
                  )}
                </If>
              }
            >
              <Text class="text-xs font-medium text-warn">{stateLabels.approval}</Text>
            </If>
          }
        />
      </SwipeRow>
    </ContextMenu>
  );
}
