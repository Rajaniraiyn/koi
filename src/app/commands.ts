// The app's commands: name, icon, keystroke, macOS menu place, applicability and action. The
// palette, the menu bar (`app.tsx`) and Settings › Keyboard read them, and this module binds them.
//
// A keystroke has one owner so it never runs twice: macOS's menu bar by default (the composer's
// rich editor keeps keys from it, so `composerKey` binds over it) and the keymap elsewhere;
// `binding: "keymap"` keeps it in the keymap everywhere; `binding: "component"` leaves it to a
// component of its own. A command that does not apply is hidden, dimmed and inert.
import type { ViewRef } from "nsh";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Columns2,
  Command as CommandIcon,
  Copy,
  Cpu,
  FileDiff,
  FoldVertical,
  FolderPlus,
  FolderTree,
  Globe,
  Keyboard,
  ListChecks,
  Plus,
  MessageSquare,
  MessageSquareDashed,
  PanelBottom,
  PanelLeft,
  PanelRight,
  QrCode,
  Rows2,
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
import { agents, busy, type Host, type SessionInfo } from "../host";
import { permissionModesIn } from "../harness/access";
import { hosts, pairing } from "./machines";
import { activeShares, conversationPlace, dockControls, moveConversation, moveToSplit, newPanelId, openInShown, splitShown, toggleDock, toggleTerminal } from "../panels";
import { stacked } from "../ui/space";
import { addWorkspace, isScratch, newSession, startScratch } from "../sidebar/model";
import { copyPath, deleteSession, share } from "../sidebar/actions";
import { appKey, composerKey, keys } from "../lib/keys";
import { toggleSteps } from "../conversation/disclosure";
import { noteKey } from "../lib/input";
import { inPage, menuBar } from "../lib/traits";
import { chooseHarness, chooseMode, chooseModel, showCommands, togglePalette } from "./palette";
import { atHome, closeSession, openSession, openSettings, pairingDialog, shown, shownSession } from "./nav";
import { toggleSidebar } from "../ui/sidebar-layout";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { confirm } from "../ui/dialog";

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
  /** Who binds `shortcut`: the menu bar on macOS and the keymap elsewhere, unless this says otherwise. */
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

/** Every session, machine by machine. */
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

const docked = () => !!dockControls();
/** Splits are the side-by-side layout's: a stacked window shows its panels as one page. */
const splits = () => docked() && !stacked();

export const registry: Command[] = [
  { id: "settings", title: "Settings", icon: Settings, group: "Commands", keywords: ["preferences", "options", "pair", "devices", "connect", "agents"], shortcut: keys.settings, menu: { in: "Koi", title: "Settings…" }, run: () => openSettings() },
  { id: "new-session", title: "New session", icon: SquarePen, group: "Commands", keywords: ["create", "thread", "chat"], shortcut: keys.newSession, menu: { in: "File", title: "New Session" }, run: () => newSession() },
  { id: "new-scratch", title: "New session without a workspace", icon: MessageSquareDashed, group: "Commands", keywords: ["create", "scratch"], shortcut: keys.newScratch, menu: { in: "File", title: "New Session Without a Workspace" }, run: () => void startScratch() },
  { id: "add-workspace", title: "Add a workspace…", icon: FolderPlus, group: "Machines", keywords: ["folder", "project", "open"], shortcut: keys.addWorkspace, menu: { in: "File", title: "Add Workspace…", separated: true }, when: () => hosts().length > 0, run: () => addWorkspace() },
  { id: "palette", title: "Command palette", icon: Search, group: "Commands", shortcut: keys.palette, binding: "keymap", hidden: true, menu: { in: "View", title: "Command Palette…" }, run: () => togglePalette() },
  { id: "commands", title: "Commands", icon: CommandIcon, group: "Commands", shortcut: keys.commands, binding: "keymap", hidden: true, menu: { in: "View", title: "Commands…" }, run: () => showCommands() },
  { id: "sidebar", title: "Toggle sidebar", icon: PanelLeft, group: "Commands", keywords: ["hide", "show", "view"], shortcut: keys.sidebar, menu: { in: "View", title: "Toggle Sidebar", separated: true }, when: () => !stacked() || atHome(), run: () => toggleSidebar() },
  { id: "previous", title: "Previous session", icon: ArrowUp, group: "Commands", keywords: ["up", "go"], shortcut: keys.previous, menu: { in: "View", title: "Previous Session" }, run: () => step(-1) },
  { id: "next", title: "Next session", icon: ArrowDown, group: "Commands", keywords: ["down", "go"], shortcut: keys.next, menu: { in: "View", title: "Next Session" }, run: () => step(1) },
  // The keyboard's way to the side panels (VS Code's Mod+Alt+B); a pointer's are the rails' New tab, a tab dragged to
  // an edge and the palette. Empty, they open with the launcher; on a phone they are the panels' page.
  { id: "panel", title: "Toggle side panels", icon: PanelRight, group: "Panels", keywords: ["dock", "right", "secondary", "sidebar", "hide", "show"], shortcut: keys.panel, binding: "keymap", menu: { in: "View", title: "Toggle Side Panels", separated: true }, when: docked, run: () => toggleDock("right") },
  { id: "split-right", title: "Split right", icon: Columns2, group: "Panels", keywords: ["split", "group", "side", "editor"], shortcut: keys.split, binding: "keymap", menu: { in: "View", title: "Split Right" }, when: splits, run: () => splitShown("right") },
  { id: "split-down", title: "Split down", icon: Rows2, group: "Panels", keywords: ["split", "group", "below", "editor"], menu: { in: "View", title: "Split Down" }, when: splits, run: () => splitShown("down") },
  { id: "move-right", title: "Move tab into a split on the right", icon: Columns2, group: "Panels", keywords: ["split", "group", "move", "editor"], when: () => splits() && activeShares(), run: () => moveToSplit("right") },
  { id: "move-down", title: "Move tab into a split below", icon: Rows2, group: "Panels", keywords: ["split", "group", "move", "editor"], when: () => splits() && activeShares(), run: () => moveToSplit("down") },
  { id: "terminal", title: "Toggle terminal", icon: SquareTerminal, group: "Panels", keywords: ["shell", "console", "bottom", "panel", "dock", "hide", "show"], shortcut: keys.terminal, binding: "keymap", menu: { in: "View", title: "Toggle Terminal" }, when: docked, run: () => toggleTerminal() },
  { id: "bottom", title: "Toggle bottom panel", icon: PanelBottom, group: "Panels", keywords: ["dock", "hide", "show"], shortcut: keys.bottom, binding: "keymap", menu: { in: "View", title: "Toggle Bottom Panel" }, when: docked, run: () => toggleDock("bottom") },
  { id: "changes", title: "Show changes", icon: FileDiff, group: "Panels", keywords: ["diff", "git", "review"], shortcut: keys.changes, binding: "keymap", menu: { in: "View", title: "Show Changes" }, when: docked, run: () => openInShown({ kind: "changes" }) },
  { id: "files", title: "Show files", icon: FolderTree, group: "Panels", keywords: ["tree", "explorer", "browse"], menu: { in: "View", title: "Show Files" }, when: docked, run: () => openInShown({ kind: "files" }) },
  { id: "new-terminal", title: "New terminal", icon: SquareTerminal, group: "Panels", keywords: ["shell", "console"], when: docked, run: () => openInShown({ kind: "terminal", id: newPanelId() }) },
  { id: "browser", title: "Open browser", icon: Globe, group: "Panels", keywords: ["web", "preview", "page", "localhost"], when: docked, run: () => openInShown({ kind: "browser", url: "", id: newPanelId() }) },
  { id: "move-conversation", title: "Move conversation to the side panel", icon: PanelRight, group: "Panels", keywords: ["chat", "dock", "right"], when: () => docked() && conversationPlace() === "center", run: () => moveConversation("right") },
  { id: "center-conversation", title: "Move conversation to the center", icon: MessageSquare, group: "Panels", keywords: ["chat", "dock", "editor"], when: () => docked() && conversationPlace() !== "center", run: () => moveConversation("center") },
  onSession({
    id: "steps",
    title: "Show or hide this turn's steps",
    icon: ListChecks,
    keywords: ["expand", "collapse", "tools", "work", "worked"],
    shortcut: keys.steps,
    menu: { in: "View", title: "Show or Hide Turn Steps" },
    when: (_, session) => session.hasMessages !== false,
    run: (host, session) => toggleSteps({ host, session: session.id }),
  }),
  onSession({ id: "stop", title: "Stop the agent", icon: Square, keywords: ["cancel", "interrupt"], shortcut: keys.stop, menu: { in: "Session", title: "Stop" }, when: (_, session) => busy(session.status), run: (host, session) => host.stop(session.id) }),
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
    detail: (_, session) => permissionModesIn(agents[session.agent].harness, session.nativeOptions).find((mode) => mode.id === session.permissionMode)?.label,
    run: () => chooseMode(),
  }),
  // The agent's own compaction, where its harness declares one (`HarnessContext.compact`), while it is idle.
  onSession({
    id: "compact",
    title: "Compact conversation",
    icon: FoldVertical,
    keywords: ["summarize", "context", "tokens", "shrink", "clear"],
    menu: { in: "Session", title: "Compact" },
    when: (_, session) => !!agents[session.agent].harness.context?.compact && session.hasMessages !== false && !busy(session.status) && !session.queue.length,
    run: (host, session) => host.compact(session.id).catch((error) => notify(messageOf(error), { tone: "error" })),
  }),
  onSession({
    id: "choose-harness",
    title: "Switch harness…",
    icon: Bot,
    keywords: ["agent"],
    keepsOpen: true,
    when: (_, session) => !busy(session.status) && !session.queue.length,
    run: chooseHarness,
  }),
  onSession({ id: "copy-path", title: "Copy workspace path", icon: Copy, keywords: ["clipboard", "folder"], menu: { in: "Session", title: "Copy Path", separated: true }, detail: (_, session) => session.workspace, when: (host, session) => !isScratch(host, session.workspace), run: (_, session) => copyPath(session.workspace) }),
  onSession({
    id: "remove-worktree",
    title: "Remove isolated checkout",
    icon: Trash2,
    keywords: ["worktree", "checkout", "cleanup", "branch"],
    menu: { in: "Session", title: "Remove Isolated Checkout" },
    when: (host) => !!(host as Host & { worktrees?: unknown }).worktrees,
    run: async (host, session) => {
      const api = (host as Host & { worktrees?: { info(path: string): Promise<{ state: string; summary?: string; path: string } | undefined>; remove(path: string, opts?: { discard?: boolean }): Promise<{ removed: boolean; reason?: string }> } }).worktrees;
      if (!api) return;
      const info = await api.info(session.workspace).catch(() => undefined);
      if (!info) { notify("This session is not in an isolated checkout."); return; }
      const dirty = info.state === "dirty" || info.state === "kept";
      const msg = dirty ? `This checkout has ${info.summary ?? "changes"}. Remove it anyway?` : `Remove clean checkout ${info.path}?`;
      if (!(await confirm("Remove isolated checkout", "Remove", msg, dirty))) return;
      const res = await api.remove(session.workspace, { discard: dirty });
      if (!res?.removed) notify(res?.reason ?? "Could not remove checkout", { tone: "error" });
      else notify("Isolated checkout removed.");
    },
  }),
  onSession({ id: "share", title: "Share transcript", icon: Share, keywords: ["export", "markdown", "send"], menu: { in: "Session", title: "Share…" }, run: (host, session, anchor) => void share(host, session, anchor) }),
  onSession({ id: "close", title: "Close session", icon: X, run: (host, session) => closeSession(host, session.id) }),
  onSession({ id: "delete", title: "Delete session…", icon: Trash2, keywords: ["remove"], menu: { in: "Session", title: "Delete…", separated: true }, run: (host, session) => deleteSession(host, session) }),
  { id: "pair", title: "Pair a device…", detail: () => "Show this machine's pairing code", icon: QrCode, group: "Machines", keywords: ["qr", "phone", "code"], when: () => !!pairing(), run: () => pairingDialog.set("code") },
  { id: "add-machine", title: "Add a machine…", icon: Plus, group: "Machines", keywords: ["connect", "pair", "device", "remote", "ssh", "koi"], when: () => !inPage, run: () => pairingDialog.set("connect") },
  { id: "shortcuts", title: "Keyboard shortcuts", icon: Keyboard, group: "Commands", keywords: ["keys", "help"], menu: { in: "Help", title: "Keyboard Shortcuts" }, run: () => openSettings("keyboard") },
];

export const applies = (command: Command) => command.when?.() ?? true;
export const run = (command: Command, anchor?: ViewRef) => (applies(command) ? command.run(anchor) : undefined);
/** The commands of `menu`, in order. */
export const menuOf = (menu: MenuName) => registry.filter((command) => command.menu?.in === menu);
/** The keystrokes Settings › Keyboard lists: each command's that has one. */
export const shortcuts = () => registry.flatMap((command) => (command.shortcut ? [{ label: command.title, keys: [command.shortcut] }] : []));

for (const command of registry) {
  const { shortcut, binding } = command;
  if (!shortcut || binding === "component") continue;
  const owner = menuBar && command.menu && binding !== "keymap" ? composerKey : appKey;
  // A keymap binding fires only for a hardware key on iOS and Android: it says one is in use.
  owner(shortcut, () => {
    noteKey();
    void run(command);
  });
}
