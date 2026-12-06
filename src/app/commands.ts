// The app's commands, once: what each is called, its icon, its keystroke,
// where it sits in macOS's menu bar, when it applies and what it does. The
// command palette lists them (with the sessions and workspaces it finds), the
// menu bar is laid out from their `menu` places (`app.tsx`), Settings ›
// Keyboard shows their keystrokes, and this module binds those keystrokes.
//
// A keystroke has one owner, so it never runs twice. By default that is macOS's
// menu bar (whose item's shortcut chooses it) and the keymap elsewhere;
// `binding: "keymap"` keeps it in the keymap everywhere, its menu item showing
// it (a keystroke goes to a binding before the menu); `binding: "component"`
// is bound by a component of its own (the model picker's Mod+Shift+M), only
// shown here. The composer's rich editor keeps keys from the menu bar, so
// there the menu's keystrokes are bound over it (`composerKey`). A command
// that does not apply now is left out of the palette, dimmed in the menu bar,
// and its keystroke does nothing.
import type { ViewRef } from "nsh";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Command as CommandIcon,
  Copy,
  Cpu,
  FileDiff,
  FolderPlus,
  FolderTree,
  Globe,
  Keyboard,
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
  ShieldCheck,
  Square,
  SquarePen,
  SquareTerminal,
  Trash2,
  X,
} from "nsh-icon-lucide";
import { agents, agentIds, type Host, permissionModesOf, type SessionInfo } from "../host";
import { hosts, pairing, servingMachine } from "../sync/machines";
import { conversationPlace, dockControls, moveConversation, newPanelId, openInShown, toggleDock } from "../panels";
import { addWorkspace, isScratch, newSession, startScratch } from "../sidebar/model";
import { copyPath, deleteSession, share } from "../sidebar/actions";
import { appKey, composerKey } from "../ui/app-keys";
import { mac } from "../lib/platform";
import { chooseMode, chooseModel, showCommands, togglePalette } from "./palette";
import { keys } from "./keys";
import { closeSession, openSession, openSettings, pairingDialog, shown, shownSession, toggleSidebar } from "./nav";

/** macOS's menus that hold commands. */
export type MenuName = "Koi" | "File" | "View" | "Session" | "Help";

export type Command = {
  id: string;
  /** In sentence case: the palette's row, Settings › Keyboard. */
  title: string;
  icon: string;
  /** The palette's group. */
  group: string;
  keywords?: string[];
  /** Muted words after the title, as it is now (the session's model). */
  detail?: () => string | undefined;
  shortcut?: string;
  /** Who binds `shortcut` (above): the menu bar on macOS and the keymap elsewhere, unless this says otherwise. */
  binding?: "keymap" | "component";
  /** Its item in macOS's menu bar: the menu, its label in Title Case, a separator above it. */
  menu?: { in: MenuName; title: string; separated?: boolean };
  /** Not a row of the palette (the palette's own toggles). */
  hidden?: boolean;
  /** It does something risky: the destructive tone. */
  danger?: boolean;
  /** It leaves the palette open on another list (a model to choose). */
  keepsOpen?: boolean;
  /** Whether it applies now (a session shown, one working, a dock on screen). */
  when?: () => boolean;
  /** Runs it; `anchor` is where it was asked from, when that is a place on screen. */
  run: (anchor?: ViewRef) => void | Promise<void>;
};

/** Every session, machine by machine, as the sidebar lists them. */
export const allSessions = () => hosts().flatMap((host) => host.sessions().map((session) => ({ host, session })));

/** Opens the session `by` places after the one shown, wrapping around. */
function step(by: 1 | -1) {
  const list = allSessions();
  if (!list.length) return;
  const at = list.findIndex(({ host, session }) => shown()?.host === host && shown()?.id === session.id);
  const next = list[(at + by + list.length) % list.length];
  if (next) openSession(next.host, next.session.id);
}

/** A command on the session shown: it applies while there is one (and `when` holds for it). */
function onSession(
  command: Omit<Command, "run" | "when" | "detail" | "group"> & {
    when?: (host: Host, session: SessionInfo) => boolean;
    detail?: (host: Host, session: SessionInfo) => string | undefined;
    run: (host: Host, session: SessionInfo, anchor?: ViewRef) => void | Promise<void>;
  },
): Command {
  return {
    ...command,
    group: "Current session",
    when: () => {
      const here = shownSession();
      return !!here && (command.when?.(here.host, here.session) ?? true);
    },
    detail: command.detail && (() => {
      const here = shownSession();
      return here && command.detail?.(here.host, here.session);
    }),
    run: (anchor) => {
      const here = shownSession();
      if (here) return command.run(here.host, here.session, anchor);
    },
  };
}

const busy = (session: SessionInfo) => session.status === "submitted" || session.status === "streaming";
const docked = () => !!dockControls();

/** Every command, in each menu's order. */
export const registry: Command[] = [
  { id: "settings", title: "Settings", icon: Settings, group: "Commands", keywords: ["preferences", "options", "pair", "devices", "connect", "agents"], shortcut: keys.settings, menu: { in: "Koi", title: "Settings…" }, run: () => openSettings() },
  { id: "new-session", title: "New session", icon: SquarePen, group: "Commands", keywords: ["create", "thread", "chat"], shortcut: keys.newSession, menu: { in: "File", title: "New Session" }, run: () => newSession() },
  { id: "new-scratch", title: "New session without a workspace", icon: MessageSquareDashed, group: "Commands", keywords: ["create", "scratch"], shortcut: keys.newScratch, menu: { in: "File", title: "New Session Without a Workspace" }, run: () => void startScratch() },
  { id: "add-workspace", title: "Add a workspace…", icon: FolderPlus, group: "Machines", keywords: ["folder", "project", "open"], shortcut: keys.addWorkspace, menu: { in: "File", title: "Add Workspace…", separated: true }, when: () => hosts().length > 0, run: () => addWorkspace() },
  { id: "palette", title: "Command palette", icon: Search, group: "Commands", shortcut: keys.palette, binding: "keymap", hidden: true, menu: { in: "View", title: "Command Palette…" }, run: () => togglePalette() },
  { id: "commands", title: "Commands", icon: CommandIcon, group: "Commands", shortcut: keys.commands, binding: "keymap", hidden: true, menu: { in: "View", title: "Commands…" }, run: () => showCommands() },
  { id: "sidebar", title: "Toggle sidebar", icon: PanelLeft, group: "Commands", keywords: ["hide", "show", "view"], shortcut: keys.sidebar, menu: { in: "View", title: "Toggle Sidebar", separated: true }, run: () => toggleSidebar() },
  { id: "previous", title: "Previous session", icon: ArrowUp, group: "Commands", keywords: ["up", "go"], shortcut: keys.previous, menu: { in: "View", title: "Previous Session" }, run: () => step(-1) },
  { id: "next", title: "Next session", icon: ArrowDown, group: "Commands", keywords: ["down", "go"], shortcut: keys.next, menu: { in: "View", title: "Next Session" }, run: () => step(1) },
  { id: "panel", title: "Toggle side panel", icon: PanelRight, group: "Panels", keywords: ["dock", "right", "secondary", "sidebar", "hide", "show"], shortcut: keys.panel, binding: "keymap", menu: { in: "View", title: "Toggle Side Panel", separated: true }, when: docked, run: () => toggleDock("right") },
  { id: "terminal", title: "Toggle bottom panel", icon: PanelBottom, group: "Panels", keywords: ["dock", "terminal", "shell", "hide", "show"], shortcut: keys.terminal, binding: "keymap", menu: { in: "View", title: "Toggle Bottom Panel" }, when: docked, run: () => toggleDock("bottom") },
  { id: "changes", title: "Show changes", icon: FileDiff, group: "Panels", keywords: ["diff", "git", "review"], shortcut: keys.changes, binding: "keymap", menu: { in: "View", title: "Show Changes" }, when: docked, run: () => openInShown({ kind: "changes" }) },
  { id: "files", title: "Show files", icon: FolderTree, group: "Panels", keywords: ["tree", "explorer", "browse"], menu: { in: "View", title: "Show Files" }, when: docked, run: () => openInShown({ kind: "files" }) },
  { id: "new-terminal", title: "New terminal", icon: SquareTerminal, group: "Panels", keywords: ["shell", "console"], when: docked, run: () => openInShown({ kind: "terminal", id: newPanelId() }) },
  { id: "browser", title: "Open browser", icon: Globe, group: "Panels", keywords: ["web", "preview", "page", "localhost"], when: docked, run: () => openInShown({ kind: "browser", url: "", id: newPanelId() }) },
  { id: "move-conversation", title: "Move conversation to the side panel", icon: PanelRight, group: "Panels", keywords: ["chat", "dock", "right"], when: () => docked() && conversationPlace() === "center", run: () => moveConversation("right") },
  { id: "center-conversation", title: "Move conversation to the center", icon: MessageSquare, group: "Panels", keywords: ["chat", "dock", "editor"], when: () => docked() && conversationPlace() !== "center", run: () => moveConversation("center") },
  onSession({ id: "stop", title: "Stop the agent", icon: Square, keywords: ["cancel", "interrupt"], shortcut: keys.stop, menu: { in: "Session", title: "Stop" }, when: (_, session) => busy(session), run: (host, session) => host.stop(session.id) }),
  onSession({
    id: "model",
    title: "Change model…",
    icon: Cpu,
    keywords: ["llm"],
    shortcut: keys.model,
    binding: "component",
    keepsOpen: true,
    menu: { in: "Session", title: "Model…", separated: true },
    detail: (_, session) => session.model ?? "Default",
    run: () => chooseModel(),
  }),
  onSession({
    id: "permissions",
    title: "Change permission mode…",
    icon: ShieldCheck,
    keywords: ["approval", "access", "plan"],
    keepsOpen: true,
    menu: { in: "Session", title: "Mode…" },
    detail: (_, session) => permissionModesOf(session.agent).find((mode) => mode.id === session.permissionMode)?.label,
    run: () => chooseMode(),
  }),
  // Before its first prompt, a session can still change agent.
  ...agentIds.map((agent) =>
    onSession({
      id: `agent-${agent}`,
      title: `Switch to ${agents[agent].label}`,
      icon: Bot,
      keywords: ["agent"],
      when: (host, session) => session.agent !== agent && host.chat(session.id).messages.length === 0,
      run: (host, session) => host.setAgent(session.id, agent),
    }),
  ),
  onSession({ id: "copy-path", title: "Copy workspace path", icon: Copy, keywords: ["clipboard", "folder"], menu: { in: "Session", title: "Copy Path", separated: true }, detail: (_, session) => session.workspace, when: (host, session) => !isScratch(host, session.workspace), run: (_, session) => copyPath(session.workspace) }),
  onSession({ id: "share", title: "Share transcript", icon: Share, keywords: ["export", "markdown", "send"], menu: { in: "Session", title: "Share…" }, run: (host, session, anchor) => void share(host, session, anchor) }),
  onSession({ id: "close", title: "Close session", icon: X, run: (host, session) => closeSession(host, session.id) }),
  onSession({ id: "delete", title: "Delete session…", icon: Trash2, keywords: ["remove"], menu: { in: "Session", title: "Delete…", separated: true }, run: (host, session) => deleteSession(host, session) }),
  { id: "pair", title: "Pair a device…", detail: () => "Show this machine's pairing code", icon: QrCode, group: "Machines", keywords: ["qr", "phone", "code"], when: () => !!pairing(), run: () => pairingDialog.set("code") },
  { id: "connect", title: "Connect to a machine…", icon: Link, group: "Machines", keywords: ["pair", "device", "remote"], when: () => !servingMachine, run: () => pairingDialog.set("connect") },
  { id: "shortcuts", title: "Keyboard shortcuts", icon: Keyboard, group: "Commands", keywords: ["keys", "help"], menu: { in: "Help", title: "Keyboard Shortcuts" }, run: () => openSettings("keyboard") },
];

/** Whether `command` applies now. */
export const applies = (command: Command) => command.when?.() ?? true;
/** Runs `command` when it applies. */
export const run = (command: Command, anchor?: ViewRef) => (applies(command) ? command.run(anchor) : undefined);
/** The commands of `menu`, in order. */
export const menuOf = (menu: MenuName) => registry.filter((command) => command.menu?.in === menu);
/** @deprecated phase 2: `shortcuts()`. The app-wide commands with keystrokes, as Settings › Keyboard lists them. */
export const commands = registry.filter((command) => command.group === "Commands" && command.shortcut && !command.hidden);
/** The keystrokes Settings › Keyboard lists: each command's that has one. */
export const shortcuts = () => registry.flatMap((command) => (command.shortcut ? [{ label: command.title, keys: [command.shortcut] }] : []));

// Each keystroke bound by its one owner.
for (const command of registry) {
  const { shortcut, binding } = command;
  if (!shortcut || binding === "component") continue;
  const owner = mac && command.menu && binding !== "keymap" ? composerKey : appKey;
  owner(shortcut, () => void run(command));
}
