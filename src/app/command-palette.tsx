// The command palette (Mod+K): one field over every session (on every
// connected machine, most recent first), every workspace and every command
// that applies now (`commands.ts`), filtered by nsh's `Command` on their names
// and keywords. Mod+Shift+P opens it on the commands alone. Commands used
// lately come first. Every "New session" opens the draft (`startIn`), which
// makes the session when its first prompt is sent.
import { computed, Text, View } from "nsh";
import { Command } from "nsh/base";
import { Icon } from "nsh-icon";
import { Folder, FolderPlus, MessageSquare, MessageSquareDashed, Search } from "nsh-icon-lucide";
import { z } from "zod";
import { agents } from "../host";
import { persisted } from "../lib/persisted";
import { hosts } from "../sync/machines";
import { addWorkspaceOn, folderName, isScratch, startIn, stateOf } from "../sidebar/model";
import { StateMark } from "../sidebar/state-mark";
import { ago, fullTime } from "../ui/age";
import { Tip } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { controlHeight, iconSize } from "../ui/scale";
import { terminal, touch } from "../lib/platform";
import { allSessions, applies, type Command as AppCommand, registry, run } from "./commands";
import { keys } from "./keys";
import { openSession } from "./nav";
import { close, commandsPage, type Entry, open, page, query, show } from "./palette";

/** A command that applies now, as a row. */
const entryOf = (command: AppCommand): Entry => ({ ...command, detail: command.detail?.(), command: true, run: () => run(command) });
/** The palette's groups of commands, in order (the registry is in the menu bar's). */
const groups = ["Commands", "Current session", "Panels", "Machines"];
const rank = (entry: Entry) => groups.indexOf(entry.group);
/** The commands the palette lists now, with adding a workspace on each other machine. */
const commandEntries = () => [...registry.filter((command) => !command.hidden && applies(command)).map(entryOf), ...otherMachines()].sort((a, b) => rank(a) - rank(b));

/** Commands chosen lately, newest first; kept on this device. */
const recent = persisted<string[]>("palette-recent", [], z.array(z.string()));
const used = (id: string) => recent.set([id, ...recent().filter((other) => other !== id)].slice(0, 5));

/** With several machines, adding a workspace on each of the others (Add a workspace… adds on this one). */
const otherMachines = (): Entry[] =>
  hosts()
    .slice(1)
    .map((host) => ({ id: `workspace\n${host.name}`, title: `Add a workspace on ${host.name}…`, icon: FolderPlus, group: "Machines", keywords: ["folder", "project", "open"], run: () => addWorkspaceOn(host) }));

/** The root list: sessions, workspaces, then every command; with no query, commands used lately first and the latest sessions only. */
function rootEntries(): Entry[] {
  const several = hosts().length > 1;
  const typed = !!query().trim();
  const sessions = allSessions()
    .sort((a, b) => b.session.updated - a.session.updated)
    .slice(0, typed ? undefined : 8)
    .map(({ host, session }): Entry => {
      const scratch = isScratch(host, session.workspace);
      return {
        id: `open\n${host.name}\n${session.id}`,
        title: session.title,
        detail: [scratch ? "No workspace" : folderName(session.workspace), several ? host.name : undefined].filter(Boolean).join(" · "),
        icon: scratch ? MessageSquareDashed : MessageSquare,
        group: "Sessions",
        keywords: [host.name, agents[session.agent].label, folderName(session.workspace)],
        age: session.updated,
        state: stateOf(host, session),
        run: () => openSession(host, session.id),
      };
    });
  const workspaces = hosts().flatMap((host) =>
    host.workspaces().map((path): Entry => ({
      id: `new\n${host.name}\n${path}`,
      title: `New session in ${folderName(path)}`,
      detail: [path.replace(host.home, "~"), several ? host.name : undefined].filter(Boolean).join(" · "),
      icon: Folder,
      group: "Workspaces",
      keywords: [path, host.name, "workspace", "project"],
      run: () => startIn({ host, path }),
    })),
  );
  const rest = commandEntries();
  const lately = typed ? [] : recent().flatMap((id) => rest.filter((entry) => entry.id === id).map((entry) => ({ ...entry, group: "Recently used" })));
  return [...lately, ...sessions, ...workspaces, ...rest.filter((entry) => !lately.some((each) => each.id === entry.id))];
}

export function CommandPalette() {
  const rows = computed(() => {
    const at = page();
    return at ? (at.entries?.() ?? commandEntries()) : rootEntries();
  });
  const byId = computed(() => new Map(rows().map((row) => [row.id, row])));
  const choose = ({ id }: { id: string }) => {
    const row = byId().get(id);
    if (!row) return;
    if (row.command) used(row.id);
    if (!row.keepsOpen) close();
    void row.run();
  };
  return (
    <Dialog open={open()} onClose={close} class="mx-auto mt-16 w-full max-w-150 shrink overflow-hidden rounded-(--radius) border border-border bg-popover shadow-2xl" accessibilityLabel="Command palette">
      <Command
        items={rows().map((row) => ({ id: row.id, label: row.title, keywords: [...(row.keywords ?? []), ...(row.detail ? [row.detail] : [])], group: row.group, shortcut: row.shortcut }))}
        query={query()}
        onQueryChange={(event) => query.set(event.query)}
        onSelect={choose}
        onCancel={() => (page() && page() !== commandsPage ? show() : close())}
        autoFocus
        placeholder={page()?.placeholder ?? "Search sessions, workspaces and commands"}
        accessibilityLabel="Commands"
        searchAccessibilityLabel="Search commands"
        separator={false}
        searchPrefix={<Icon icon={Search} size={iconSize.base} class="text-muted-foreground" />}
        searchSuffix={<If when={page()}>{(at) => <Text class="rounded-(--radius-control) bg-accent px-1.5 py-0.5 text-xs text-accent-foreground">{at().title}</Text>}</If>}
        searchBarClass="flex-row items-center gap-2 border-b border-border px-4"
        searchClass={`${touch ? "min-h-13" : "min-h-12"} flex-1 text-base text-foreground`}
        listClass="max-h-96 px-2 py-2"
        itemClass={`group ${controlHeight} justify-center rounded-(--radius-control) px-2 focus:bg-accent`}
        // A terminal draws the rows from the list's edge, so a heading inset as a window's would sit a Cell right of them.
        groupClass={terminal ? "pt-1" : "px-2 pt-2 pb-1"}
        renderGroup={(group) => <Text class="text-xs font-medium text-muted-foreground">{group.heading}</Text>}
        renderItem={(entry) => {
          const row = () => byId().get(entry.id);
          return (
            <View class="w-full min-w-0 flex-row items-center gap-3">
              <View class="w-4 items-center">
                <Icon icon={row()?.icon ?? MessageSquare} size={iconSize.base} class={row()?.danger ? "text-destructive" : "text-muted-foreground group-focus:text-accent-foreground"} />
              </View>
              <View class="min-w-0 flex-1 flex-row items-baseline gap-2 overflow-hidden">
                <Text class={`min-w-0 shrink line-clamp-1 text-sm ${row()?.danger ? "text-destructive" : "text-popover-foreground"}`}>{entry.label}</Text>
                <If when={row()?.detail}>{(detail) => <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground" style={{ textOverflow: "ellipsis-middle" }}>{detail()}</Text>}</If>
              </View>
              <If when={row()?.state}>{(state) => <StateMark state={state()} />}</If>
              <If when={row()?.age}>{(age) => <If when={ago(age())}>{(text) => <Text tooltip={<Tip label={fullTime(age())} />} class="min-w-8 text-right text-xs text-muted-foreground tabular-nums">{text()}</Text>}</If>}</If>
              <If when={entry.shortcutLabel}>{(label) => <Text class="text-xs text-muted-foreground">{label()}</Text>}</If>
            </View>
          );
        }}
        empty={<Text class="px-4 py-10 text-center text-sm text-muted-foreground">No matches</Text>}
      />
    </Dialog>
  );
}

/** @deprecated phase 2: from ./keys. */
export { keys };
/** @deprecated phase 2: from ./palette. */
export { chooseMode, chooseModel, type Entry, showCommands, togglePalette } from "./palette";
/** @deprecated phase 2: from ./commands (Settings › Keyboard should list `shortcuts()`). */
export { commands } from "./commands";
