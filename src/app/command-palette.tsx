// The command palette (Mod+K): one field over every session, workspace and applicable command, each command with the
// key the keymap runs it with; Mod+Shift+P opens it on the commands alone. Recently used commands come first.
import { press } from "../ui/states";
import { cleanup, computed, Text, View } from "nsh";
import { Command } from "nsh/base";
import { Icon } from "../ui/glyph";
import { z } from "zod";
import { agents } from "../host";
import { nameOf } from "../lib/path";
import { persisted } from "../lib/persisted";
import { hosts } from "./machines";
import { addWorkspaceOn, isScratch, startIn, stateOf } from "../sidebar/model";
import { StateMark } from "../sidebar/state-mark";
import { Shortcut } from "../ui/shortcut";
import { ago, fullTime } from "../ui/time";
import { Tip } from "../ui/button";
import { intentDelay } from "../ui/row";
import { Dialog } from "../ui/dialog";
import { controlHeight, fieldHeight, iconSize } from "../ui/scale";
import { keyOf } from "../lib/keys";
import { cells } from "../lib/traits";
import { allSessions, applies, type Command as AppCommand, registry, run } from "./commands";
import { openSession } from "./nav";
import { searchTranscripts, transcriptEntries } from "./transcript-search";
import { close, commandsPage, type Entry, open, page, query, show } from "./palette";
import * as icon from "../ui/icon";

const entryOf = (command: AppCommand): Entry => ({ ...command, detail: command.detail?.(), shortcut: command.action && keyOf(command.action), command: true, run: () => run(command) });
/** The palette's groups of commands, in order. */
const groups = ["Commands", "Current session", "Panels", "Machines"];
const rank = (entry: Entry) => groups.indexOf(entry.group);
const commandEntries = () => [...registry.filter((command) => !command.hidden && applies(command)).map(entryOf), ...otherMachines()].sort((a, b) => rank(a) - rank(b));

/** Commands chosen lately, newest first. */
const recent = persisted<string[]>("palette-recent", [], z.array(z.string()));
const used = (id: string) => recent.set([id, ...recent().filter((other) => other !== id)].slice(0, 5));

/** Adding a workspace on each machine but the first (Add a workspace… adds on this one). */
const otherMachines = (): Entry[] =>
  hosts()
    .slice(1)
    .map((host) => ({ id: `workspace\n${host.id}`, title: `Add a workspace on ${host.name}…`, icon: icon.addFolder, group: "Machines", keywords: ["folder", "project", "open"], run: () => addWorkspaceOn(host) }));

/** The root list: sessions, workspaces, then commands; with no query, recent commands first and only the latest sessions. */
function rootEntries(typed: boolean): Entry[] {
  const several = hosts().length > 1;
  const sessions = allSessions()
    .sort((a, b) => b.session.updated - a.session.updated)
    .slice(0, typed ? undefined : 8)
    .map(({ host, session }): Entry => {
      const scratch = isScratch(host, session.workspace);
      return {
        id: `open\n${host.id}\n${session.id}`,
        title: session.title,
        detail: [scratch ? "No workspace" : nameOf(session.workspace), several ? host.name : undefined].filter(Boolean).join(" · "),
        icon: scratch ? icon.scratch : icon.chat,
        group: "Sessions",
        keywords: [host.name, agents[session.agent].label, nameOf(session.workspace)],
        age: session.updated,
        state: stateOf(host, session),
        run: () => openSession(host, session.id),
        prefetch: () => host.prefetchChat?.(session.id),
      };
    });
  const workspaces = hosts().flatMap((host) =>
    host.workspaces().map((path): Entry => ({
      id: `new\n${host.id}\n${path}`,
      title: `New session in ${nameOf(path)}`,
      detail: [path.replace(host.home, "~"), several ? host.name : undefined].filter(Boolean).join(" · "),
      icon: icon.folder,
      group: "Workspaces",
      keywords: [path, host.name, "workspace", "project"],
      run: () => startIn({ host, path }),
    })),
  );
  const rest = commandEntries();
  const lately = typed ? [] : recent().flatMap((id) => rest.filter((entry) => entry.id === id).map((entry) => ({ ...entry, group: "Recently used" })));
  return [...lately, ...sessions, ...workspaces, ...(typed ? transcriptEntries() : []), ...rest.filter((entry) => !lately.some((each) => each.id === entry.id))];
}

/** Two entries draw and search alike (their `run` may be a fresh closure doing the same). */
const sameEntry = (a: Entry, b: Entry) =>
  a.id === b.id &&
  a.title === b.title &&
  a.detail === b.detail &&
  a.icon === b.icon &&
  a.group === b.group &&
  a.shortcut === b.shortcut &&
  a.age === b.age &&
  a.state === b.state &&
  a.danger === b.danger &&
  a.keepsOpen === b.keepsOpen &&
  a.command === b.command &&
  (a.keywords ?? []).join("\n") === (b.keywords ?? []).join("\n");
const sameEntries = (a: Entry[], b: Entry[]) => a.length === b.length && a.every((entry, at) => sameEntry(entry, b[at]));

/** A row's muted words after its title; a transcript match shows its first matched words emphasized. */
function Detail(props: { text: string; marks?: Entry["marks"] }) {
  return (
    <If when={props.marks?.[0]} else={<Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground" style={{ textOverflow: "ellipsis-middle" }}>{props.text}</Text>}>
      {(mark) => (
        <View class="min-w-0 flex-1 flex-row overflow-hidden">
          <Text class="min-w-0 shrink line-clamp-1 text-xs text-muted-foreground">{props.text.slice(0, mark().start)}</Text>
          <Text class="shrink-0 text-xs font-medium text-popover-foreground">{props.text.slice(mark().start, mark().end)}</Text>
          <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">{props.text.slice(mark().end)}</Text>
        </View>
      )}
    </If>
  );
}

export function CommandPalette() {
  searchTranscripts();
  // Typing narrows the rows in the list itself; only whether there is a query changes them.
  const typed = computed(() => !!query().trim());
  const rows = computed(
    () => {
      const at = page();
      return at ? (at.entries?.() ?? commandEntries()) : rootEntries(typed());
    },
    { equals: sameEntries },
  );
  const byId = computed(() => new Map(rows().map((row) => [row.id, row])));
  const choose = ({ id }: { id: string }) => {
    const row = byId().get(id);
    if (!row) return;
    if (row.command) used(row.id);
    if (!row.keepsOpen) close();
    void row.run();
  };
  // The highlight resting on a session for a moment (not one passing as the keys run down the list) reads its newest page.
  let resting: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(resting));
  const highlighted = ({ highlighted: id }: { highlighted: string | null }) => {
    clearTimeout(resting);
    const row = id === null ? undefined : byId().get(id);
    if (row?.prefetch) resting = setTimeout(row.prefetch, intentDelay);
  };
  return (
    <Dialog open={open()} onClose={close} motion="instant" class="mx-auto mt-16 w-full max-w-150 shrink overflow-hidden rounded-(--radius)" accessibilityLabel="Command palette">
      <Command
        items={rows().map((row) => ({ id: row.id, label: row.title, keywords: [...(row.keywords ?? []), ...(row.detail ? [row.detail] : [])], group: row.group, shortcut: row.shortcut }))}
        query={query()}
        onQueryChange={(event) => query.set(event.query)}
        onSelect={choose}
        onHighlightChange={highlighted}
        onCancel={() => (page() && page() !== commandsPage ? show() : close())}
        autoFocus
        placeholder={page()?.placeholder ?? "Search sessions, workspaces and commands"}
        accessibilityLabel="Commands"
        searchAccessibilityLabel="Search commands"
        separator={false}
        searchPrefix={<Icon icon={icon.search} size={iconSize.inline} class="text-muted-foreground" />}
        searchSuffix={<If when={page()}>{(at) => <Text class="rounded-(--radius-control) bg-accent px-1.5 py-0.5 text-xs text-accent-foreground">{at().title}</Text>}</If>}
        searchBarClass="flex-row items-center gap-2 border-b-(length:--hairline) border-border px-4"
        searchClass={`${fieldHeight} flex-1 text-base text-foreground`}
        listClass="max-h-96 px-2 py-2"
        itemClass={`group ${controlHeight} justify-center rounded-(--radius-control) px-2 focus:bg-accent ${press.fill()}`}
        // A terminal draws rows from the list's edge, so an inset heading would sit a cell right of them.
        groupClass={cells ? "pt-1" : "px-2 pt-2 pb-1"}
        renderGroup={(group) => <Text class="text-xs font-medium text-muted-foreground">{group.heading}</Text>}
        renderItem={(entry) => {
          const row = computed(() => byId().get(entry.id), { equals: (a, b) => a === b || (!!a && !!b && sameEntry(a, b)) });
          return (
            <View class="w-full min-w-0 flex-row items-center gap-3">
              <View class="w-4 items-center">
                <Icon icon={row()?.icon ?? icon.chat} size={iconSize.inline} class={row()?.danger ? "text-destructive" : "text-muted-foreground group-focus:text-accent-foreground"} />
              </View>
              <View class="min-w-0 flex-1 flex-row items-baseline gap-2 overflow-hidden">
                <Text class={`min-w-0 shrink line-clamp-1 text-sm ${row()?.danger ? "text-destructive" : "text-popover-foreground"}`}>{entry.label}</Text>
                <If when={row()?.detail}>{(detail) => <Detail text={detail()} marks={row()?.marks} />}</If>
              </View>
              <If when={row()?.state}>{(state) => <StateMark state={state()} />}</If>
              <If when={row()?.age}>{(age) => <If when={ago(age())}>{(text) => <Text tooltip={<Tip label={fullTime(age())} />} class="min-w-8 text-right text-xs text-muted-foreground tabular-nums">{text()}</Text>}</If>}</If>
              <If when={entry.shortcutLabel}>{(label) => <Shortcut label={label()} />}</If>
            </View>
          );
        }}
        empty={<Text class="px-4 py-10 text-center text-sm text-muted-foreground">No matches</Text>}
      />
    </Dialog>
  );
}
