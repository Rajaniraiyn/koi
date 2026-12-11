// The sidebar's list: machine → workspace → session, one virtualized `List` (`lines.ts` flattens it), so a machine
// with hundreds of sessions keeps only the lines near the viewport mounted, and only theirs read the clock.
//
// Three levels, each told apart by its weight and its height, as Rex's sidebar is:
// - A machine is named only once there are several (or it cannot be reached): one machine is implied. Each named
//   machine is a heading an item's height, led by its device (a laptop here, a globe elsewhere) and named in the
//   strongest weight, folding away like a workspace, so many machines stay a short list of names, each folded one
//   carrying its most urgent state. A section's space comes before it.
// - A workspace is a small label (meta size, bold, muted, its full path in the tooltip) on the dense `row`, over its
//   sessions, newest first, the first few shown and "Show N more" for the rest. Folded, it carries its sessions' most
//   urgent state and their count. Its name starts where the marks of its items do.
//   Where a blur draws (`headingsStick`), it sticks to the top while its sessions scroll under it, blurring them, and
//   the next workspace's heading pushes it off, as iOS's sectioned lists and Android's sticky headers do. Nothing
//   snaps (`DESIGN.md`, "Sidebar").
// - A new conversation's draft is a line of its own above the sessions, newest typed first: the unfinished work is
//   what you return to, so it leads. A session's own draft is not a second line: its line wears the pen (and, untitled,
//   the prompt as its title).
// - A session is one navigation item (`nav-row`, roomier than the headings): its harness's mark (`harnessIcon`) on
//   the heading's edge, its title, its state and age trailing, so a turn's spinner and an approval's mark stay seen
//   whatever the mark. No line has a fill at rest; the open session has the one subtle selected fill, the row's own
//   rounded shape, as hover's is. Its Archive (Rex's close) shows on the hovered line and stays on the open one.
// - A heading never fills under the pointer: its chevron (at its end, shown at rest only while folded) and its action
//   appear instead, as Rex's do (`Row`).
// - Acting on a line is `Actions`: a right click's menu with a pointer, a long press's sheet with a finger. No swipes:
//   a sideways swipe in the phone's drawer is the drawer's own (it closes it), and Android's lists of conversations
//   take a held finger, not a swipe, for their actions. Delete asks first.
//
// Cells are reused for other lines (`List`): every part reads its line where it uses it, and what a line remembers
// (folded, showing all) is data keyed by its place (`nav.ts`, `lines.ts`), never a signal of the cell.
//
// What a cell costs (`row-budget.test.tsx` holds it at 200 and at 5,000 sessions): a session's cell is its harness's
// mark, its title and its age, and nothing else at rest, 35 mount items (a bare row with those is 31; a working row's spinner adds 8), where it was 95.
// A session's line is its place (machine and id); its parts read the session by id (`sessionOf`, one computed per cell,
// which wakes them only when that session's object changed), the age in one binding so one reader of the clock. Nodes a
// cell makes: its line's `narrow`, the cell's `kind`, a session's `session` and `state`. Everything that only a pointer
// or a finger uses is drawn when it can be used: the Archive chip and the tooltip while the line is hovered or focused
// (`hot`: the list's `pointed` cell, never data), and the actions menu once for the whole list (`ListActions`, around
// the `List`, for the line the pointer, the focus or a finger is on) rather than a context menu and a sheet in each
// cell. The workspace's and the machine's chips stay drawn (they are few, and a pointer finds them by their label).
import { cleanup, computed, context, effect, List, reduceMotion, signal, token, untracked, Text, View, type ListRef, type ViewRef } from "nsh";
import { Icon } from "../ui/glyph";
import type { JSX } from "nsh/jsx-runtime";
import { draftOf } from "../composer/drafts";
import type { MachineEntry } from "../sync/machine";
import { isOpen, openSession, placeKey, shown, toggleCollapsed } from "../app/nav";
import { sessionOf } from "../host/session-table";
import type { SessionInfo } from "../host";
import { ago, showsTimes } from "../ui/time";
import { Button, IconButton } from "../ui/button";
import { type ActionGroup, Actions } from "../ui/actions";
import { groupsOf } from "../ui/menu";
import { glide } from "../ui/motion";
import { headingGround, headingsStick, list, Row } from "../ui/row";
import { HarnessIcon } from "../ui/harness-icon";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { reveal } from "../ui/states";
import { type } from "../ui/type";
import { hovering, keyed } from "../lib/input";
import { conventions } from "../lib/traits";
import { askForget, draftActions, machineActions, runDraftAction, runSessionAction, runWorkspaceAction, sessionActions, workspaceActions } from "./actions";
import { addWorkspaceOn, severalMachines, type SessionState, startIn, stateOf } from "./model";
import { hintOf } from "./hint";
import { act, actionFor, kinds } from "./machine";
import { StateMark } from "./state-mark";
import { DraftMark, DraftRow } from "./draft-row";
import { type After, type Fold, keep, type Line, type LineKind, type Lines, linesOf, toggleShowAll } from "./lines";
import * as icon from "../ui/icon";

/** Each kind of line's actions, as groups. */
const sessionGroups = groupsOf(sessionActions);
const machineGroups = groupsOf(machineActions);
const draftGroups = groupsOf(draftActions);
const workspaceGroups = groupsOf(workspaceActions(false));
const scratchGroups = groupsOf(workspaceActions(true));

/** Folds or unfolds a heading's lines; the lines below glide to their new place on the structural spring the window's
 * layout moves on, while the folded lines go, or the unfolded ones show, at once where they stand (`glide`). */
const fold = (key: string) => glide(() => toggleCollapsed(key));

/** The space after a line: the rows' gap inside a group, a group's step after a workspace's last line, a section's
 * after a machine's. Padding of the line's own cell, so a heading's fill reaches it and the list keeps no gaps of its
 * own between cells that are reused for lines of every kind. */
const spaceAfter: Record<After, string> = {
  row: "pb-(--row-gap)",
  group: "pb-(--space-gap)",
  section: "pb-(--space-section)",
  end: "pb-3",
};

const isKind = <K extends LineKind>(line: Line, kind: K): line is Extract<Line, { kind: K }> => line.kind === kind;

/** The cell's line as one kind, for the view of that kind: the last line of that kind it showed, so a view about to be
 * replaced (its cell given a line of another kind) never reads a line it cannot show. */
function narrow<K extends LineKind>(line: () => Line, kind: K, first: Extract<Line, { kind: K }>): () => Extract<Line, { kind: K }> {
  let last = first;
  return () => {
    const now = line();
    if (isKind(now, kind)) last = now;
    return last;
  };
}

/** A folded heading's meta: its lines' most urgent state, then how many there are. */
function Folded(props: { fold: Fold }) {
  return (
    <>
      <If when={props.fold.state !== "idle"} else={<If when={props.fold.drafts}><DraftMark /></If>}>
        <StateMark state={props.fold.state} />
      </If>
      <If when={props.fold.count}>
        <Text class={`${type.meta} text-faint tabular-nums`}>{String(props.fold.count)}</Text>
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

/** What a cell tells its line about the user: whether it is on this cell (`hot`), and the cell's own reports that it is
 * (`near`, with the view a menu's share anchors to) or is not (`far`). */
type Hot = { hot: () => boolean; near: (anchor?: ViewRef) => void; far: () => void };

function MachineHeading(props: { line: () => Extract<Line, { kind: "machine" }> } & Hot) {
  const machine = () => props.line().machine;
  return (
    <Row
      kind="section"
      label={machine().name}
      nav
      mark={<Icon icon={kinds[machine().kind].device} size={iconSize.inline} class="text-muted-foreground" />}
      expanded={props.line().open}
      onPress={() => fold(props.line().key)}
      accessibilityLabel={props.line().open ? `Collapse ${machine().name}` : `Expand ${machine().name}`}
      trailing={<If when={props.line().fold}>{(folded) => <Folded fold={folded()} />}</If>}
      onNear={props.near}
      onFar={props.far}
      action={
        <If when={machine().state.host}>
          {/* Plus on a folder: adds an item (a workspace) to this machine's collection (DESIGN.md, "Icons"). */}
          {(host) => <IconButton kind="chip" icon={icon.addFolder} label={`Add a workspace on ${host().name}`} onPress={() => addWorkspaceOn(host())} class={reveal()} />}
        </If>
      }
    />
  );
}

function StatusLine(props: { line: () => Extract<Line, { kind: "status" }> }) {
  const machine = () => props.line().machine;
  const status = () => actionFor(machine().state);
  return (
    <Row
      label={status().text}
      tone="faint"
      mark={
        <If when={status().action} else={<Spinner size={iconSize.inline} class="text-faint" />}>
          {(action) => <Icon icon={action().icon} size={iconSize.inline} class="text-faint" />}
        </If>
      }
      onPress={status().action ? () => act(machine()) : undefined}
      accessibilityLabel={status().action ? `${status().action?.label} (${machine().name})` : undefined}
    />
  );
}

function WorkspaceHeading(props: { line: () => Extract<Line, { kind: "workspace" }> } & Hot) {
  const line = props.line;
  const start = () => startIn({ host: line().host, path: line().path, scratch: line().scratch });
  return (
    <Row
      kind="group"
      label={line().name}
      tip={props.hot() && !line().scratch ? line().path : undefined}
      expanded={line().open}
      onPress={() => fold(placeKey(line().host, line().path))}
      accessibilityLabel={line().open ? `Collapse ${line().name}` : `Expand ${line().name}`}
      trailing={<If when={line().fold}>{(folded) => <Folded fold={folded()} />}</If>}
      onNear={props.near}
      onFar={props.far}
      // Compose: a new session (DESIGN.md, "Icons"), here in this workspace.
      action={<IconButton kind="chip" icon={icon.newChat} label={line().scratch ? "New session without a workspace" : `New session in ${line().name}`} onPress={start} class={reveal()} />}
    />
  );
}

/** A session's quiet trailing meta, each part a view of its own in the row's columns: a draft's pen, its state's mark,
 * its age. `covered`: the line's Archive floats over the age (a pointer hovers the line, or it is the open one), so the
 * age gives way; the state's mark stays. The age sits a mark's gap (6) from it, a little closer than the columns (8). */
function SessionMeta(props: { state: () => SessionState; draft: () => boolean; updated: () => number; covered: () => string }) {
  const marked = () => props.state() !== "idle" || props.draft();
  return (
    <>
      <If when={props.draft() && props.state() === "idle"}>
        <DraftMark />
      </If>
      <If when={props.state() !== "idle"}>
        <StateMark state={props.state()} hint={false} />
      </If>
      {/* One binding, so one reader of the clock (`ago`): an `If` on the age reads it twice. With times off it is hidden. */}
      <Text class={`${showsTimes() ? "" : "hidden"} ${marked() ? "-ms-0.5" : ""} ${props.covered()} ${type.meta} text-faint tabular-nums`}>{ago(props.updated())}</Text>
    </>
  );
}

function SessionLine(props: { line: () => Extract<Line, { kind: "session" }>; space: () => string } & Hot) {
  const line = props.line;
  // The session by id, from the machine's table: a computed that wakes the parts below only when its session's object
  // changed (the one derived node of the cell; the parts read it in their own bindings). A line whose session just went
  // keeps the last it had until the cell is given another.
  const session = computed<SessionInfo | undefined>((was) => sessionOf(line().host, line().id) ?? was);
  const state = computed<SessionState>(() => {
    const now = session();
    return now ? stateOf(line().host, now) : "idle";
  });
  const title = () => session()?.title ?? "";
  const draft = () => draftOf(line().host, line().id).split("\n", 1)[0]?.trim() ?? "";
  const untitled = () => title() === "New session";
  const open = () => isOpen(line().host, line().id);
  const covered = () => (!hovering() ? "" : open() ? "opacity-0" : "group-hover:opacity-0");
  let anchor: ViewRef | undefined;
  return (
    <Row
      label={untitled() && draft() ? draft() : title()}
      tone={untitled() ? "faint" : state() === "unread" ? "strong" : undefined}
      nav
      mark={<HarnessIcon harness={session()?.agent} />}
      selected={open()}
      onPress={() => openSession(line().host, line().id)}
      onIntent={() => line().host.prefetchChat?.(line().id)}
      ref={(node) => (anchor = node)}
      onNear={() => props.near(anchor)}
      onFar={props.far}
      space={props.space()}
      tip={hovering() && props.hot() ? hintOf(session(), state()) : undefined}
      trailing={<SessionMeta state={state} draft={() => !!draft()} updated={() => session()?.updated ?? 0} covered={covered} />}
      // Over the age; with times off there is none to give way, so it takes its own column beside the state's mark.
      overlay={showsTimes()}
      // Rex's close: archiving takes the line out of the list and keeps everything. A pointer's only, on the hovered
      // or the open line; a finger has the long press's sheet, where Archive is too.
      actionOn={hovering() && (props.hot() || open())}
      action={<IconButton kind="chip" icon={icon.archive} label="Archive session" onPress={() => void archive(line())} class={open() ? "" : reveal()} />}
    />
  );
}

const archive = (line: Extract<Line, { kind: "session" }>) => {
  const session = untracked(() => sessionOf(line.host, line.id));
  if (session) return runSessionAction(line.host, session, "archive");
};

function MoreLine(props: { line: () => Extract<Line, { kind: "more" }> }) {
  // An empty column a mark's tile wide, so the words start under the titles they add to, not under the workspace's name.
  return <Row label={props.line().all ? "Show less" : `Show ${props.line().hidden} more`} tone="faint" mark={<View class="w-(--control-xs)" />} onPress={() => glide(() => toggleShowAll(props.line().place))} />;
}

function EmptyLine(props: { line: () => Extract<Line, { kind: "empty" }> }) {
  const host = () => props.line().host;
  return (
    <SideEmpty
      icon={icon.addFolder}
      title="No workspaces yet"
      text={`Add a folder${severalMachines() ? ` on ${host().name}` : ""} to start sessions in it.`}
      // With one machine the main pane's welcome already offers this.
      action={severalMachines() ? <Button variant="secondary" icon={icon.addFolder} label="Add workspace…" accessibilityLabel={`Add workspace on ${host().name}`} onPress={() => addWorkspaceOn(host())} /> : undefined}
    />
  );
}

/** The line a pointer, a finger or the focus is on: its cell's current line (read when asked, since the cell may be
 * given another line under a pointer that has not moved) and the view a menu's share anchors to. */
type Acting = { line: () => Line; anchor: ViewRef | undefined };

/** What the list tells its cells: the key of the heading stuck over lines that pass under it now, if one is; the cell
 * the user is on (`pointed`: a cell, not a line, so it stays the one hovered as a scroll gives it other lines); and where
 * to report the line it shows (`ListActions`). */
const ListContext = context<{ covering: () => string | undefined; pointed: () => symbol | undefined; point: (cell: symbol | undefined) => void; acting: (on: Acting) => void }>({
  covering: () => undefined,
  pointed: () => undefined,
  point: () => {},
  acting: () => {},
});

/** The space around a row that stands in its cell with no view around it: the list's side inset, and the space after. */
const marginAfter: Record<After, string> = {
  row: "mb-(--row-gap)",
  group: "mb-(--space-gap)",
  section: "mb-(--space-section)",
  end: "mb-3",
};

/** One cell: its line's view, made again only when the line's kind changes. A session's or a draft's line is its row
 * alone, with its space as margins (one view fewer in each of the many cells); the other kinds sit in a view that
 * carries their space after, which a workspace's heading, stuck over the lines passing under it, blurs them with
 * (`headingGround`). The cell tells the list when the user is on it: its parts that only that user can use are drawn then
 * (`hot`), and the list's actions are for its line. */
function Cell(props: { line: () => Line }) {
  const line = props.line;
  const { covering, pointed, point, acting } = ListContext();
  const kind = computed(() => line().kind);
  const heading = () => kind() === "workspace";
  const ground = () => headingGround(covering() === line().key);
  const me = Symbol();
  const hot = () => pointed() === me;
  const near = (anchor?: ViewRef) => {
    point(me);
    acting({ line, anchor });
  };
  const far = () => {
    if (untracked(pointed) === me) point(undefined);
  };
  const user = { hot, near, far };
  const space = () => `mx-2 ${marginAfter[line().after]}`;
  return () => {
    kind();
    const now = untracked(line);
    if (isKind(now, "session")) return <SessionLine line={narrow(line, "session", now)} space={space} {...user} />;
    if (isKind(now, "draft")) {
      const draft = narrow(line, "draft", now);
      return <DraftRow draft={() => draft().draft} space={space} {...user} />;
    }
    return (
      <View class={`${list.inset} ${spaceAfter[line().after]}`} style={heading() ? ground().style : undefined}>
        {others(line, now, user)}
      </View>
    );
  };
}

/** The view of a line that is neither a session nor a draft. */
function others(line: () => Line, now: Line, user: Hot) {
  if (isKind(now, "machine")) return <MachineHeading line={narrow(line, "machine", now)} {...user} />;
  if (isKind(now, "status")) return <StatusLine line={narrow(line, "status", now)} />;
  if (isKind(now, "workspace")) return <WorkspaceHeading line={narrow(line, "workspace", now)} {...user} />;
  if (isKind(now, "more")) return <MoreLine line={narrow(line, "more", now)} />;
  if (isKind(now, "empty")) return <EmptyLine line={narrow(line, "empty", now)} />;
  return <Text class={`px-2 pt-3 ${type.meta} text-faint`}>{now.kind === "note" ? now.text : ""}</Text>;
}

/** The actions of the line the user is on, one menu and one sheet for the whole list: a right click's menu or a long
 * press's sheet (`Actions`) for a line of any kind that has actions (a session, a draft, a workspace, another machine). */
function ListActions(props: { on: () => Acting | undefined; children: JSX.Element }) {
  const line = () => props.on()?.line();
  const session = () => {
    const now = line();
    return now && isKind(now, "session") ? sessionOf(now.host, now.id) : undefined;
  };
  const about = (): { title?: string; groups: readonly ActionGroup[] } => {
    const now = line();
    if (!now) return { groups: [] };
    if (isKind(now, "session")) return { title: session()?.title, groups: sessionGroups };
    if (isKind(now, "workspace")) return { title: now.name, groups: now.scratch ? scratchGroups : workspaceGroups };
    if (isKind(now, "draft")) return { title: "Draft", groups: draftGroups };
    if (isKind(now, "machine") && now.machine.kind !== "this") return { title: now.machine.name, groups: machineGroups };
    return { groups: [] };
  };
  const choose = (id: string, anchor?: ViewRef) => {
    const now = untracked(line);
    if (!now) return;
    const own = untracked(props.on)?.anchor ?? anchor;
    if (isKind(now, "session")) {
      const known = sessionActions.find((action) => action.id === id);
      const at = untracked(session);
      if (known && at) void runSessionAction(now.host, at, known.id, own);
    } else if (isKind(now, "workspace")) {
      const known = workspaceActions(now.scratch).find((action) => action.id === id);
      if (known) void runWorkspaceAction(now.host, now.path, known.id, now.scratch);
    } else if (isKind(now, "draft")) {
      const known = draftActions.find((action) => action.id === id);
      if (known) void runDraftAction(now.draft, known.id);
    } else if (isKind(now, "machine")) void askForget(now.machine);
  };
  return (
    <Actions class="min-h-0 flex-1" title={about().title} groups={about().groups} onSelect={choose}>
      {props.children}
    </Actions>
  );
}

/** The machines the sidebar lists now: whether there are sessions to search. */
export const listed = signal<readonly MachineEntry[]>([]);

/** The key of the line that shows `shown()`'s session. */
const shownKey = () => {
  const open = shown();
  return open ? `session:${placeKey(open.host, open.id)}` : undefined;
};

/**
 * The machines' sessions as one virtualized list. `named` names a machine even when it is the only one (previews).
 * Opening a session off screen (Next session, a notification, the palette) scrolls its line into view, at once from
 * the keyboard and under reduced motion; a line already in view stays where it is.
 */
export function SessionList(props: { machines: readonly MachineEntry[]; named?: boolean; refreshing?: boolean; onRefresh?: () => void; empty?: JSX.Element }) {
  const lines = computed<Lines>((was) => keep(was, linesOf(props.machines, props.named)));
  effect(() => listed.set(props.machines));
  cleanup(() => listed.set([]));
  const acting = signal<Acting>();
  const pointed = signal<symbol>();
  const viewable = signal<ReadonlySet<string>>(new Set());
  // The first line in view: past a sticky heading's own place, that heading sticks over the lines passing under it.
  const first = signal(0);
  const covering = computed(() => {
    const { lines: all, sticky } = lines();
    const stuck = sticky.filter((at) => at <= first()).at(-1);
    return stuck !== undefined && stuck < first() ? all[stuck]?.key : undefined;
  });
  const ref = signal<ListRef>();
  effect(() => {
    const key = shownKey();
    const node = ref();
    if (!key || !node) return;
    untracked(() => {
      if (viewable().has(key)) return;
      const index = lines().lines.findIndex((line) => line.key === key);
      // The middle of the viewport: clear of the heading stuck at its top.
      if (index >= 0) node.scrollToIndex({ index, viewPosition: 0.5, animated: !keyed() && !reduceMotion() });
    });
  });
  const told = { covering, pointed, point: pointed.set, acting: acting.set };
  return (
    <ListActions on={acting}>
      <List
        ref={ref.set}
        testID="sessions"
        each={lines().lines}
        keyExtractor={(line) => line.key}
        stickyHeaderIndices={headingsStick ? lines().sticky : undefined}
        estimatedItemSize={token("nav-row") + token("row-gap")}
        onViewableItemsChange={({ viewableItems }) => {
          viewable.set(new Set(viewableItems.map((token) => token.key)));
          first.set(viewableItems.length ? Math.min(...viewableItems.map((token) => token.index)) : 0);
        }}
        refreshing={props.refreshing}
        onRefresh={props.onRefresh}
        empty={props.empty}
        keyboardDismissMode={conventions.keyboardDismiss}
        contentClass="pt-1"
        class="flex-1 bg-transparent"
      >
        {(line) => (
          <ListContext.Provider value={told}>
            <Cell line={line} />
          </ListContext.Provider>
        )}
      </List>
    </ListActions>
  );
}

/** One machine's list (previews). */
export const MachineSection = (props: { machine: MachineEntry; named?: boolean }) => <SessionList machines={[props.machine]} named={props.named} />;
