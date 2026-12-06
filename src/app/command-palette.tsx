// The command palette (Mod+K): one field over every session (on every
// connected machine, most recent first), every workspace and every command,
// filtered by nsh's `Command` on their names and keywords. Mod+Shift+P opens
// it on the commands alone. Commands used lately come first. Global commands
// have keystrokes (`mod` is Cmd on Apple systems, Ctrl elsewhere), shown in
// each row as the system writes them; app.tsx binds them (on macOS, in its
// menu bar). In a browser, which keeps Mod+N, Mod+B, Mod+Shift+P and the like
// for itself, they are Alt's instead (`keys`). Every "New session" opens the
// draft (`startIn`), which makes the session when its first prompt is sent.
import { computed, platform, signal, Storage, Text, View } from "nsh";
import { Command } from "nsh/base";
import { Icon } from "nsh-icon";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Copy,
  Cpu,
  FileDiff,
  Folder,
  FolderPlus,
  FolderTree,
  Globe,
  Link,
  MessageSquare,
  MessageSquareDashed,
  PanelBottom,
  PanelLeft,
  PanelRight,
  QrCode,
  Search,
  Settings,
  Share,
  ShieldAlert,
  ShieldCheck,
  Square,
  SquarePen,
  SquareTerminal,
  Trash2,
  X,
} from "nsh-icon-lucide";
import { agents, agentIds, permissionModesOf, scratchPath } from "../host";
import { Dialog } from "../ui/dialog";
import { controlHeight, iconSize } from "../ui/scale";
import { addWorkspace, copyPath, deleteSession, folderName, newSession, startIn, startScratch, StateMark, stateOf, type SessionState } from "../sidebar/sidebar";
import { hosts, pairing, servingMachine } from "../sync/machines";
import { conversationPlace, dockControls, moveConversation, newPanelId, openInShown, toggleDock } from "../panels";
import { closeSession, openSession, openSettings, pairingDialog, picking, shown, shownSession, toggleSidebar } from "./nav";
import { ago, fullTime } from "../ui/age";
import { appKey } from "../ui/app-keys";
import { Tip } from "../ui/icon-button";
import { shareSession } from "./share";
import { notify } from "../ui/toast";
import { terminal, touch } from "../lib/platform";

export type Entry = {
  id: string;
  title: string;
  /** Muted words after the title: a session's workspace and machine, a workspace's path. */
  detail?: string;
  icon: string;
  group: string;
  keywords?: string[];
  shortcut?: string;
  /** A session's age, at the row's end. */
  age?: number;
  /** A session's state, as its mark. */
  state?: SessionState;
  /** It does something risky (a mode that skips every approval): the destructive tone. */
  danger?: boolean;
  /** It leaves the palette open on another list (a model to choose). */
  keepsOpen?: boolean;
  run: () => void | Promise<void>;
};

/** Every session, machine by machine, as the sidebar lists them. */
const allSessions = () => hosts().flatMap((host) => host.sessions().map((session) => ({ host, session })));

/** Opens the session `by` places after the one shown, wrapping around. */
function step(by: 1 | -1) {
  const list = allSessions();
  if (!list.length) return;
  const at = list.findIndex(({ host, session }) => shown()?.host === host && shown()?.id === session.id);
  const next = list[(at + by + list.length) % list.length];
  if (next) openSession(next.host, next.session.id);
}

/** The palette's state: open, its query, and the list it shows (the root, or another: the commands, a model to choose). */
const open = signal(false);
const query = signal("");
type Page = { title: string; placeholder: string; entries: () => Entry[] };
const page = signal<Page>();
function show(at?: Page) {
  page.set(at);
  query.set("");
  open.set(true);
}
const close = () => open.set(false);

/** Commands chosen lately, newest first; kept on this device. */
const recent = signal<string[]>([]);
Storage.getItem("palette-recent").then((saved) => saved && recent.set(JSON.parse(saved)));
function used(id: string) {
  recent.set([id, ...recent().filter((other) => other !== id)].slice(0, 5));
  void Storage.setItem("palette-recent", JSON.stringify(recent()));
}

/** Lists the models of the shown session's agent, to choose one. */
async function chooseModel() {
  const here = shownSession();
  if (!here) return;
  const { host, session } = here;
  const group = agents[session.agent].label;
  const models = signal<Entry[]>([]);
  show({ title: "Model", placeholder: `Model for “${session.title}”`, entries: models });
  const listed = await host.models(session.agent).catch(() => []);
  models.set([
    { id: "model\n", title: "Default", detail: group, icon: Cpu, group, run: () => host.setModel(session.id, null) },
    ...listed.map((model) => ({ id: `model\n${model.id}`, title: model.label, detail: model.description, icon: Cpu, group, keywords: [model.id], run: () => host.setModel(session.id, model.id) })),
  ]);
}

/** Lists the permission modes the shown session's agent offers, to choose one. */
function chooseMode() {
  const here = shownSession();
  if (!here) return;
  const { host, session } = here;
  show({
    title: "Permission mode",
    placeholder: `Permission mode for “${session.title}”`,
    entries: () =>
      permissionModesOf(session.agent).map((mode) => ({
        id: `mode\n${mode.id}`,
        title: mode.label,
        detail: [session.permissionMode === mode.id ? "Current" : undefined, mode.description].filter(Boolean).join(" · "),
        icon: mode.icon ?? (mode.dangerous ? ShieldAlert : ShieldCheck),
        danger: mode.dangerous,
        group: agents[session.agent].label,
        keywords: [mode.id],
        run: () => host.setPermissionMode(session.id, mode.id),
      })),
  });
}

/**
 * The app's keystrokes: the desktop's, and in a browser (which keeps Mod+N for a window, Mod+Shift+P for a private
 * one, Mod+B for bookmarks, Mod+Shift+[ and ] for tabs, Mod+, for its settings) Alt's in their place. Entries,
 * tooltips and Settings › Keyboard all read them from here, so what is shown is what is bound.
 */
const web = platform.os === "web";
export const keys = {
  newSession: web ? "alt+n" : "mod+n",
  newScratch: web ? "alt+shift+n" : "mod+alt+n",
  previous: web ? "alt+shift+[" : "mod+shift+[",
  next: web ? "alt+shift+]" : "mod+shift+]",
  sidebar: web ? "alt+b" : "mod+b",
  settings: web ? "alt+," : "mod+,",
  palette: "mod+k",
  commands: web ? "alt+shift+p" : "mod+shift+p",
  // T3 Code's: its right panel, its terminal drawer and its diff. A browser keeps Mod+J (downloads) and Mod+D (a bookmark).
  panel: "mod+alt+b",
  terminal: web ? "alt+j" : "mod+j",
  changes: web ? "alt+shift+d" : "mod+d",
};

/** The app's global commands, with their keystrokes. */
export const commands: Entry[] = [
  { id: "new-session", title: "New session", icon: SquarePen, group: "Commands", keywords: ["create", "thread", "chat"], shortcut: keys.newSession, run: newSession },
  { id: "new-scratch", title: "New session without a workspace", icon: MessageSquareDashed, group: "Commands", keywords: ["create", "scratch"], shortcut: keys.newScratch, run: startScratch },
  { id: "previous", title: "Previous session", icon: ArrowUp, group: "Commands", keywords: ["up", "go"], shortcut: keys.previous, run: () => step(-1) },
  { id: "next", title: "Next session", icon: ArrowDown, group: "Commands", keywords: ["down", "go"], shortcut: keys.next, run: () => step(1) },
  { id: "sidebar", title: "Toggle sidebar", icon: PanelLeft, group: "Commands", keywords: ["hide", "show", "view"], shortcut: keys.sidebar, run: toggleSidebar },
  { id: "settings", title: "Settings", icon: Settings, group: "Commands", keywords: ["preferences", "options", "pair", "devices", "connect", "agents"], shortcut: keys.settings, run: openSettings },
];
export const togglePalette = () => (open() ? close() : show());
const commandsPage: Page = { title: "Commands", placeholder: "Run a command", entries: () => [...commands, ...sessionCommands(), ...panelCommands(), ...machineCommands()] };
export const showCommands = () => show(commandsPage);

/** The current session's commands, while one is shown (the palette's, and the macOS menu bar's Session menu). */
export function sessionCommands(): Entry[] {
  const here = shownSession();
  if (!here) return [];
  const { host, session } = here;
  const group = "Current session";
  const busy = session.status === "submitted" || session.status === "streaming";
  const fresh = host.chat(session.id).messages.length === 0;
  const scratch = session.workspace === scratchPath(host.home);
  return [
    { id: "model", title: "Change model…", detail: session.model ?? "Default", icon: Cpu, group, keywords: ["llm"], keepsOpen: true, run: chooseModel },
    { id: "permissions", title: "Change permission mode…", detail: permissionModesOf(session.agent).find((mode) => mode.id === session.permissionMode)?.label, icon: ShieldCheck, group, keywords: ["approval", "access", "plan"], keepsOpen: true, run: chooseMode },
    ...(fresh ? agentIds.filter((agent) => agent !== session.agent).map((agent): Entry => ({ id: `agent\n${agent}`, title: `Switch to ${agents[agent].label}`, icon: Bot, group, keywords: ["agent"], run: () => host.setAgent(session.id, agent) })) : []),
    ...(busy ? [{ id: "stop", title: "Stop the agent", icon: Square, group, keywords: ["cancel", "interrupt"], run: () => host.stop(session.id) }] : []),
    ...(scratch ? [] : [{ id: "copy-path", title: "Copy workspace path", detail: session.workspace, icon: Copy, group, keywords: ["clipboard", "folder"], run: () => copyPath(session.workspace) }]),
    { id: "share", title: "Share transcript", icon: Share, group, keywords: ["export", "markdown", "send"], run: () => shareSession(host, session).catch((error) => notify(error instanceof Error ? error.message : String(error), { tone: "error" })) },
    { id: "close", title: "Close session", icon: X, group, run: () => closeSession(host, session.id) },
    { id: "delete", title: "Delete session…", icon: Trash2, group, keywords: ["remove"], run: () => deleteSession(host, session) },
  ];
}

/** The panels of the dock on screen (the workspace's, a session's or the draft's), while there is one. */
export function panelCommands(): Entry[] {
  if (!dockControls()) return [];
  const group = "Panels";
  const centered = conversationPlace() === "center";
  return [
    { id: "panel", title: "Toggle side panel", icon: PanelRight, group, keywords: ["dock", "right", "secondary", "sidebar", "hide", "show"], shortcut: keys.panel, run: () => toggleDock("right") },
    { id: "terminal", title: "Toggle bottom panel", icon: PanelBottom, group, keywords: ["dock", "terminal", "shell", "hide", "show"], shortcut: keys.terminal, run: () => toggleDock("bottom") },
    { id: "changes", title: "Show changes", icon: FileDiff, group, keywords: ["diff", "git", "review"], shortcut: keys.changes, run: () => openInShown({ kind: "changes" }) },
    { id: "files", title: "Show files", icon: FolderTree, group, keywords: ["tree", "explorer", "browse"], run: () => openInShown({ kind: "files" }) },
    { id: "new-terminal", title: "New terminal", icon: SquareTerminal, group, keywords: ["shell", "console"], run: () => openInShown({ kind: "terminal", id: newPanelId() }) },
    { id: "browser", title: "Open browser", icon: Globe, group, keywords: ["web", "preview", "page", "localhost"], run: () => openInShown({ kind: "browser", url: "", id: newPanelId() }) },
    centered
      ? { id: "move-conversation", title: "Move conversation to the side panel", icon: PanelRight, group, keywords: ["chat", "dock", "right"], run: () => moveConversation("right") }
      : { id: "move-conversation", title: "Move conversation to the center", icon: MessageSquare, group, keywords: ["chat", "dock", "editor"], run: () => moveConversation("center") },
  ];
}

/** Adding workspaces and pairing. */
function machineCommands(): Entry[] {
  const several = hosts().length > 1;
  return [
    ...hosts().map((host): Entry => ({ id: `workspace\n${host.name}`, title: several ? `Add a workspace on ${host.name}…` : "Add a workspace…", icon: FolderPlus, group: "Machines", keywords: ["folder", "project", "open"], run: () => picking.set(host) })),
    ...(hosts().length ? [] : [{ id: "add-workspace", title: "Add a workspace…", icon: FolderPlus, group: "Machines", keywords: ["folder"], run: addWorkspace }]),
    ...(pairing() ? [{ id: "code", title: "Pair a device…", detail: "Show this machine's pairing code", icon: QrCode, group: "Machines", keywords: ["qr", "phone", "code"], run: () => pairingDialog.set("code") }] : []),
    ...(servingMachine ? [] : [{ id: "connect", title: "Connect to a machine…", icon: Link, group: "Machines", keywords: ["pair", "device", "remote"], run: () => pairingDialog.set("connect") }]),
  ];
}

/** The root list: sessions, workspaces, then every command; with no query, commands used lately first and the latest sessions only. */
function rootEntries(): Entry[] {
  const several = hosts().length > 1;
  const typed = !!query().trim();
  const sessions = allSessions()
    .sort((a, b) => b.session.updated - a.session.updated)
    .slice(0, typed ? undefined : 8)
    .map(({ host, session }): Entry => {
      const scratch = session.workspace === scratchPath(host.home);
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
  const rest = [...commands, ...sessionCommands(), ...panelCommands(), ...machineCommands()];
  const lately = typed ? [] : recent().flatMap((id) => rest.filter((entry) => entry.id === id).map((entry) => ({ ...entry, group: "Recently used" })));
  return [...lately, ...sessions, ...workspaces, ...rest.filter((entry) => !lately.some((each) => each.id === entry.id))];
}

export function CommandPalette() {
  const rows = computed(() => page()?.entries() ?? rootEntries());
  const byId = computed(() => new Map(rows().map((row) => [row.id, row])));
  const choose = ({ id }: { id: string }) => {
    const row = byId().get(id);
    if (!row) return;
    // A command's id is a word; a session's, a workspace's or a choice's has its parts on lines.
    if (!row.id.includes("\n")) used(row.id);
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

// The app's chords (`appKey`): they work while the composer has the focus too.
appKey(keys.palette, togglePalette);
appKey(keys.commands, showCommands);
// The panels' shortcuts act on the dock on screen (`panels/index.ts`), as their commands above; none is in `commands`, so
// app.tsx's menu bar and keymap do not bind them again.
appKey(keys.panel, () => toggleDock("right"));
appKey(keys.terminal, () => toggleDock("bottom"));
appKey(keys.changes, () => openInShown({ kind: "changes" }));
