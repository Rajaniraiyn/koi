// The sidebar's list: machine → workspace → session.
//
// - A machine is named only once there are several (or it cannot be reached): one machine is implied. Each named
//   machine is a section with the strongest heading, folding away like a workspace, so many machines stay a short list
//   of names, each folded one carrying its most urgent state.
// - A workspace is a quiet heading (meta size, muted, a chevron after its name) over its sessions, newest first, the
//   first few shown and "Show N more" for the rest. Folded, it carries its sessions' most urgent state and their count.
// - A new conversation's draft is a line of its own above the sessions, newest typed first: the unfinished work is
//   what you return to, so it leads. A session's own draft is not a second line: its line wears the pen (and, untitled,
//   the prompt as its title).
// - A session is one line: its title from the heading's edge, its state and age trailing, quietly. No line has a fill
//   at rest; the open session has the one subtle selected fill.
// - Acting on a line is `Actions`: a right click's menu with a pointer, a long press's sheet with a finger. No swipes:
//   a sideways swipe in the phone's drawer is the drawer's own (it closes it), and Android's lists of conversations
//   take a held finger, not a swipe, for their actions. Delete asks first.
import { cleanup, computed, signal, Text, View } from "nsh";
import { Icon } from "../ui/glyph";
import type { JSX } from "nsh/jsx-runtime";
import { type Host, scratchPath, type SessionInfo } from "../host";
import { draftOf, type NewDraft } from "../composer/drafts";
import type { MachineEntry } from "../sync/machine";
import { isCollapsed, isOpen, openSession, placeKey, search, toggleCollapsed } from "../app/nav";
import { ago, fullTime } from "../ui/time";
import { Button, IconButton, Tip } from "../ui/button";
import { Actions } from "../ui/actions";
import { groupsOf } from "../ui/menu";
import { glide } from "../ui/motion";
import { list, Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { reveal } from "../ui/states";
import { type } from "../ui/type";
import { askForget, machineActions, runSessionAction, runWorkspaceAction, sessionActions, workspaceActions } from "./actions";
import { addWorkspaceOn, draftsByWorkspace, matchingSessionsByWorkspace, sameSessions, severalMachines, type SessionState, startIn, stateOf, urgency } from "./model";
import { nameOf } from "../lib/path";
import { act, actionFor, connected, kinds } from "./machine";
import { StateMark } from "./state-mark";
import { DraftMark, DraftRow } from "./draft-row";
import * as icon from "../ui/icon";

/** A session's actions: a right click's menu, a long press's sheet. Each `Actions` sits in a view of its own: it lays
 * out its sheet beside its item, which would take a second gap of the list's. */
const sessionGroups = groupsOf(sessionActions);

/** Sessions a workspace lists before "Show more". */
const shownAtFirst = 6;

/** The machines listed now, for "No sessions match". */
export const listed = signal<Host[]>([]);

/** Folds or unfolds a heading's lines; the lines below glide to their new place on the structural spring the window's
 * layout moves on, while the folded lines go, or the unfolded ones show, at once where they stand (`glide`). */
const fold = (key: string) => glide(() => toggleCollapsed(key));

/** The most urgent state among `sessions`, for a folded heading. */
const mostUrgent = (host: Host, sessions: readonly SessionInfo[]): SessionState => urgency.find((state) => sessions.some((session) => stateOf(host, session) === state)) ?? "idle";

/** A folded heading's meta: its lines' most urgent state, then how many there are. */
function Folded(props: { state: SessionState; count: number; drafts?: number }) {
  return (
    <>
      <If when={props.state !== "idle"} else={<If when={props.drafts}><DraftMark /></If>}>
        <StateMark state={props.state} />
      </If>
      <If when={props.count}>
        <Text class={`${type.meta} text-faint tabular-nums`}>{String(props.count)}</Text>
      </If>
    </>
  );
}

export function SideEmpty(props: { icon: string; title: string; text: string; action?: JSX.Element }) {
  return (
    <View class={`items-start gap-1 ${list.radius} border-(length:--hairline) border-dashed border-sidebar-border p-3`}>
      <Icon icon={props.icon} size={iconSize.control} class="text-faint" />
      <Text class={`pt-1 ${type.body} font-medium text-sidebar-foreground`}>{props.title}</Text>
      <Text class={`${type.meta} text-muted-foreground`}>{props.text}</Text>
      <If when={props.action}>
        <View class="pt-2">{props.action}</View>
      </If>
    </View>
  );
}

function StatusRow(props: { machine: MachineEntry }) {
  const status = () => actionFor(props.machine.state);
  return (
    <Row
      label={status().text}
      tone="faint"
      mark={
        <If when={status().action} else={<Spinner size={iconSize.inline} class="text-faint" />}>
          {(action) => <Icon icon={action().icon} size={iconSize.inline} class="text-faint" />}
        </If>
      }
      onPress={status().action ? () => act(props.machine) : undefined}
      accessibilityLabel={status().action ? `${status().action?.label} (${props.machine.name})` : undefined}
    />
  );
}

/** `named` shows its heading even as the only machine (previews); otherwise it shows when there are several machines,
 * the machine cannot be reached, or its contents are folded. */
export function MachineSection(props: { machine: MachineEntry; named?: boolean }) {
  const machine = () => props.machine;
  const reached = () => connected(machine().state);
  const key = () => `machine:${machine().id}`;
  const open = () => !!search().trim() || !isCollapsed(key());
  const sessions = () => machine().state.host?.sessions() ?? [];
  return (
    <View class={list.groups}>
      <If when={props.named || severalMachines() || !reached() || !open()}>
        <View>
          <Actions title={machine().name} groups={machine().kind === "this" ? [] : groupsOf(machineActions)} onSelect={() => void askForget(machine())}>
            <Row
              kind="section"
              label={machine().name}
              mark={<Icon icon={kinds[machine().kind].icon} size={iconSize.inline} class="text-muted-foreground" />}
              expanded={open()}
              onPress={() => fold(key())}
              accessibilityLabel={open() ? `Collapse ${machine().name}` : `Expand ${machine().name}`}
              trailing={
                <If when={open() ? undefined : machine().state.host}>
                  {(host) => <Folded state={mostUrgent(host(), sessions())} count={sessions().length} />}
                </If>
              }
              action={
                <If when={machine().state.host}>
                  {(host) => <IconButton kind="chip" icon={icon.addFolder} label={`Add a workspace on ${host().name}`} onPress={() => addWorkspaceOn(host())} class={reveal()} />}
                </If>
              }
            />
          </Actions>
        </View>
      </If>
      {/* What keeps it from being reached shows even folded: it is the machine's state, not its contents. */}
      <If when={!reached()}>
        <StatusRow machine={machine()} />
      </If>
      <If when={open()}>
        <If when={machine().state.host}>{(host) => <Workspaces host={host()} />}</If>
      </If>
    </View>
  );
}

function Workspaces(props: { host: Host }) {
  const host = props.host;
  const scratch = scratchPath(host.home);
  const drafting = computed(() => draftsByWorkspace(host));
  const hasScratch = computed(() => host.sessions().some((session) => session.workspace === scratch) || !!drafting().get(scratch)?.length);
  const matching = computed(() => matchingSessionsByWorkspace(host));
  const offline = () => host.connected?.() === false;
  listed.update((all) => [...all, host]);
  cleanup(() => listed.update((all) => all.filter((each) => each !== host)));
  return (
    <>
      <Each of={host.workspaces()}>{(path) => <WorkspaceGroup host={host} path={path()} sessions={matching().get(path()) ?? []} drafts={drafting().get(path()) ?? []} />}</Each>
      <If when={hasScratch()}>
        <WorkspaceGroup host={host} path={scratch} sessions={matching().get(scratch) ?? []} drafts={drafting().get(scratch) ?? []} scratch />
      </If>
      <If when={!offline() && !host.workspaces().length && !hasScratch() && !search().trim()}>
        <SideEmpty
          icon={icon.addFolder}
          title="No workspaces yet"
          text={`Add a folder${severalMachines() ? ` on ${host.name}` : ""} to start sessions in it.`}
          // With one machine the main pane's welcome already offers this.
          action={severalMachines() ? <Button variant="secondary" icon={icon.addFolder} label="Add workspace…" accessibilityLabel={`Add workspace on ${host.name}`} onPress={() => addWorkspaceOn(host)} /> : undefined}
        />
      </If>
    </>
  );
}

function WorkspaceGroup(props: { host: Host; path: string; sessions: SessionInfo[]; drafts: NewDraft[]; scratch?: boolean }) {
  const host = props.host;
  const name = props.scratch ? "No workspace" : nameOf(props.path);
  const key = placeKey(host, props.path);
  const searching = () => !!search().trim();
  const open = () => searching() || !isCollapsed(key);
  const all = signal(false);
  const sessions = computed(() => props.sessions, { equals: sameSessions });
  const visible = () => (all() || searching() ? sessions() : sessions().slice(0, shownAtFirst));
  const start = () => startIn({ host, path: props.path, scratch: props.scratch });
  return (
    <If when={!searching() || sessions().length || props.drafts.length}>
      <View class={list.rows}>
        <View>
          <Actions title={name} groups={groupsOf(workspaceActions(props.scratch))} onSelect={(id) => void runWorkspaceAction(host, props.path, id, props.scratch)}>
            <Row
              kind="group"
              label={name}
              expanded={open()}
              onPress={() => fold(key)}
              accessibilityLabel={open() ? `Collapse ${name}` : `Expand ${name}`}
              trailing={
                <If when={!open()}>
                  <Folded state={mostUrgent(host, sessions())} count={sessions().length + props.drafts.length} drafts={props.drafts.length} />
                </If>
              }
              action={<IconButton kind="chip" icon={icon.newChat} label={props.scratch ? "New session without a workspace" : `New session in ${name}`} onPress={start} class={reveal()} />}
            />
          </Actions>
        </View>
        <If when={open()}>
          <Each of={props.drafts} key={(draft) => draft.key}>
            {(draft) => <DraftRow draft={draft} />}
          </Each>
          <Each of={visible()} key={(session) => session.id}>
            {(session) => <SessionRow host={host} session={session} />}
          </Each>
          <If when={!searching() && sessions().length > shownAtFirst}>
            <Row label={all() ? "Show less" : `Show ${sessions().length - shownAtFirst} more`} tone="faint" onPress={() => glide(() => all.set(!all()))} />
          </If>
        </If>
      </View>
    </If>
  );
}

/** A session's quiet trailing meta: a draft's pen, its state's mark, its age. */
function SessionMeta(props: { state: SessionState; draft: boolean; updated: number }) {
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={props.draft && props.state === "idle"}>
        <DraftMark />
      </If>
      <If when={props.state !== "idle"}>
        <StateMark state={props.state} />
      </If>
      <If when={ago(props.updated)}>
        {(age) => (
          <View tooltip={<Tip label={fullTime(props.updated)} />}>
            <Text class={`${type.meta} text-faint tabular-nums`}>{age()}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

function SessionRow(props: { host: Host; session: () => SessionInfo }) {
  const host = props.host;
  const session = props.session;
  const draft = () => draftOf(host, session().id).split("\n")[0]?.trim() ?? "";
  const untitled = () => session().title === "New session";
  const state = () => stateOf(host, session());
  return (
    <View>
      <Actions title={session().title} groups={sessionGroups} onSelect={(id, anchor) => void runSessionAction(host, session(), id, anchor)}>
        <Row
          label={untitled() && draft() ? draft() : session().title}
          tone={untitled() ? "faint" : state() === "unread" ? "strong" : undefined}
          selected={isOpen(host, session().id)}
          onPress={() => openSession(host, session().id)}
          trailing={<SessionMeta state={state()} draft={!!draft()} updated={session().updated} />}
        />
      </Actions>
    </View>
  );
}
