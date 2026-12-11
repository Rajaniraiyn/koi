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
import { cleanup, computed, context, effect, List, reduceMotion, signal, token, untracked, Text, View, type ListRef } from "nsh";
import { Icon } from "../ui/glyph";
import type { JSX } from "nsh/jsx-runtime";
import { draftOf } from "../composer/drafts";
import type { MachineEntry } from "../sync/machine";
import { isOpen, openSession, placeKey, shown, toggleCollapsed } from "../app/nav";
import { ago, fullTime } from "../ui/time";
import { Button, IconButton, Tip } from "../ui/button";
import { Actions } from "../ui/actions";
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
import { askForget, machineActions, runSessionAction, runWorkspaceAction, sessionActions, workspaceActions } from "./actions";
import { addWorkspaceOn, type SessionState, severalMachines, startIn } from "./model";
import { act, actionFor, kinds } from "./machine";
import { StateMark } from "./state-mark";
import { DraftMark, DraftRow } from "./draft-row";
import { type After, type Fold, keep, type Line, type LineKind, type Lines, linesOf, toggleShowAll } from "./lines";
import * as icon from "../ui/icon";

/** A session's actions: a right click's menu, a long press's sheet. */
const sessionGroups = groupsOf(sessionActions);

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

function MachineHeading(props: { line: () => Extract<Line, { kind: "machine" }> }) {
  const machine = () => props.line().machine;
  return (
    <Actions title={machine().name} groups={machine().kind === "this" ? [] : groupsOf(machineActions)} onSelect={() => void askForget(machine())}>
      <Row
        kind="section"
        label={machine().name}
        nav
        mark={<Icon icon={kinds[machine().kind].device} size={iconSize.inline} class="text-muted-foreground" />}
        expanded={props.line().open}
        onPress={() => fold(props.line().key)}
        accessibilityLabel={props.line().open ? `Collapse ${machine().name}` : `Expand ${machine().name}`}
        trailing={<If when={props.line().fold}>{(folded) => <Folded fold={folded()} />}</If>}
        action={
          <If when={machine().state.host}>
            {/* Plus on a folder: adds an item (a workspace) to this machine's collection (DESIGN.md, "Icons"). */}
            {(host) => <IconButton kind="chip" icon={icon.addFolder} label={`Add a workspace on ${host().name}`} onPress={() => addWorkspaceOn(host())} class={reveal()} />}
          </If>
        }
      />
    </Actions>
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

function WorkspaceHeading(props: { line: () => Extract<Line, { kind: "workspace" }> }) {
  const line = props.line;
  const start = () => startIn({ host: line().host, path: line().path, scratch: line().scratch });
  return (
    <Actions title={line().name} groups={groupsOf(workspaceActions(line().scratch))} onSelect={(id) => void runWorkspaceAction(line().host, line().path, id, line().scratch)}>
      <Row
        kind="group"
        label={line().name}
        tip={line().scratch ? undefined : line().path}
        expanded={line().open}
        onPress={() => fold(placeKey(line().host, line().path))}
        accessibilityLabel={line().open ? `Collapse ${line().name}` : `Expand ${line().name}`}
        trailing={<If when={line().fold}>{(folded) => <Folded fold={folded()} />}</If>}
        // Compose: a new session (DESIGN.md, "Icons"), here in this workspace.
        action={<IconButton kind="chip" icon={icon.newChat} label={line().scratch ? "New session without a workspace" : `New session in ${line().name}`} onPress={start} class={reveal()} />}
      />
    </Actions>
  );
}

/** A session's quiet trailing meta: a draft's pen, its state's mark, its age. `covered`: the line's Archive floats
 * over the age (a pointer hovers the line, or it is the open one), so the age gives way; the state's mark stays. */
function SessionMeta(props: { state: SessionState; draft: boolean; updated: number; covered: string }) {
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
          <View tooltip={<Tip label={fullTime(props.updated)} />} class={props.covered}>
            <Text class={`${type.meta} text-faint tabular-nums`}>{age()}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

function SessionLine(props: { line: () => Extract<Line, { kind: "session" }> }) {
  const line = props.line;
  const session = () => line().session;
  const draft = () => draftOf(line().host, session().id).split("\n", 1)[0]?.trim() ?? "";
  const untitled = () => session().title === "New session";
  const open = () => isOpen(line().host, session().id);
  return (
    <Actions title={session().title} groups={sessionGroups} onSelect={(id, anchor) => void runSessionAction(line().host, session(), id, anchor)}>
      <Row
        label={untitled() && draft() ? draft() : session().title}
        tone={untitled() ? "faint" : line().state === "unread" ? "strong" : undefined}
        nav
        mark={<HarnessIcon harness={session().agent} />}
        selected={open()}
        onPress={() => openSession(line().host, session().id)}
        onIntent={() => line().host.prefetchChat?.(session().id)}
        trailing={<SessionMeta state={line().state} draft={!!draft()} updated={session().updated} covered={!hovering() ? "" : open() ? "opacity-0" : "group-hover:opacity-0"} />}
        // Over the age; with times off there is none to give way, so it takes its own column beside the state's mark.
        overlay={!!ago(session().updated)}
        action={
          // Rex's close: archiving takes the line out of the list and keeps everything. A pointer's only, on the hovered
          // or the open line; a finger has the long press's sheet, where Archive is too.
          <If when={hovering()}>
            <IconButton kind="chip" icon={icon.archive} label="Archive session" onPress={() => void runSessionAction(line().host, session(), "archive")} class={open() ? "" : reveal()} />
          </If>
        }
      />
    </Actions>
  );
}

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

/** The key of the heading stuck over lines that pass under it now, if one is. */
const Covering = context<() => string | undefined>(() => undefined);

/** One cell: its line's view, made again only when the line's kind changes, and the space after it. A workspace's
 * heading, stuck over the lines passing under it, blurs them (`headingGround`). */
function Cell(props: { line: () => Line }) {
  const line = props.line;
  const kind = computed(() => line().kind);
  const heading = () => kind() === "workspace";
  const covering = Covering();
  const ground = () => headingGround(covering() === line().key);
  const view = () => {
    kind();
    const now = untracked(line);
    if (isKind(now, "machine")) return <MachineHeading line={narrow(line, "machine", now)} />;
    if (isKind(now, "status")) return <StatusLine line={narrow(line, "status", now)} />;
    if (isKind(now, "workspace")) return <WorkspaceHeading line={narrow(line, "workspace", now)} />;
    if (isKind(now, "draft")) {
      const draft = narrow(line, "draft", now);
      return <DraftRow draft={() => draft().draft} />;
    }
    if (isKind(now, "session")) return <SessionLine line={narrow(line, "session", now)} />;
    if (isKind(now, "more")) return <MoreLine line={narrow(line, "more", now)} />;
    if (isKind(now, "empty")) return <EmptyLine line={narrow(line, "empty", now)} />;
    return <Text class={`px-2 pt-3 ${type.meta} text-faint`}>{now.kind === "note" ? now.text : ""}</Text>;
  };
  return (
    <View class={`${list.inset} ${spaceAfter[line().after]}`} style={heading() ? ground().style : undefined}>
      {view()}
    </View>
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
  return (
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
        <Covering.Provider value={covering}>
          <Cell line={line} />
        </Covering.Provider>
      )}
    </List>
  );
}

/** One machine's list (previews). */
export const MachineSection = (props: { machine: MachineEntry; named?: boolean }) => <SessionList machines={[props.machine]} named={props.named} />;
