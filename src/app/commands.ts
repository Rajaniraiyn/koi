// The app's commands: name, icon, action, macOS menu place, applicability and run. The palette, the menu bar
// (`app.tsx`) and Settings › Keyboard read them, with the keys the keymap (src/lib/keys.ts) resolves their actions to,
// and this module handles their actions.
//
// A key has one owner so it never runs twice: macOS's menu bar by default (the composer's rich editor keeps keys from
// it, so the keymap binds those over the composer alone) and the keymap elsewhere; `handler: "keymap"` keeps it in the
// keymap everywhere; `handler: "component"` leaves the action to a component of its own. A command that does not
// apply is hidden, dimmed and inert.
import { effect, untracked, type ViewRef } from "nsh";
import { agents, busy, type Host, type SessionInfo } from "../host";
import { permissionModesIn } from "../harness/access";
import { hosts, pairing } from "./machines";
import { activeShares, dockControls, moveToSplit, newPanelId, openInShown, showTerminal, splitShown, togglePanels } from "../panels";
import { stacked } from "../ui/space";
import { addWorkspace, isScratch, newSession, startScratch } from "../sidebar/model";
import { copyPath, deleteSession, share } from "../sidebar/actions";
import { canExport, exportSession } from "./share";
import { type Action, keysOf, onAction } from "../lib/keys";
import { toggleSteps } from "../conversation/disclosure";
import { inPage, menuBar } from "../lib/traits";
import { chooseHarness, chooseMode, chooseModel, showCommands, togglePalette } from "./palette";
import { atShell, closeSession, openSession, openSettings, pairingDialog, shown, shownSession } from "./nav";
import { toggleSidebar } from "../ui/sidebar-layout";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { confirm } from "../ui/dialog";
import * as icon from "../ui/icon";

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
  /** The keymap's action that runs it: its key shows in the palette, the menu bar and Settings › Keyboard. */
  action?: Action;
  /** Who handles `action`: the menu bar on macOS and the keymap elsewhere, unless this says otherwise. */
  handler?: "keymap" | "component";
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

/**
 * Reads ahead the sessions a key press would open: the one before and the one after the session shown, each its newest
 * page only, once the shown one has rested a moment (a held key passing through many reads none of them). Call it
 * while rendering: it lasts as long as its owner.
 */
export function prefetchNeighbours() {
  effect(() => {
    const at = shown();
    let timer: ReturnType<typeof setTimeout> | undefined;
    untracked(() => {
      if (!at) return;
      timer = setTimeout(() => {
        const list = allSessions();
        const index = list.findIndex(({ host, session }) => host === at.host && session.id === at.id);
        if (index < 0) return;
        for (const by of [1, -1]) {
          const next = list[(index + by + list.length) % list.length];
          if (next && next !== list[index]) next.host.prefetchChat?.(next.session.id);
        }
      }, 120);
    });
    return () => clearTimeout(timer);
  });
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
  { id: "settings", title: "Settings", icon: icon.settings, group: "Commands", keywords: ["preferences", "options", "pair", "devices", "connect", "agents"], action: "koi::Settings", menu: { in: "Koi", title: "Settings…" }, run: () => openSettings() },
  { id: "new-session", title: "New session", icon: icon.newChat, group: "Commands", keywords: ["create", "thread", "chat"], action: "koi::NewSession", menu: { in: "File", title: "New Session" }, run: () => newSession() },
  { id: "new-scratch", title: "New session without a workspace", icon: icon.scratch, group: "Commands", keywords: ["create", "scratch"], action: "koi::NewScratch", menu: { in: "File", title: "New Session Without a Workspace" }, run: () => void startScratch() },
  { id: "add-workspace", title: "Add a workspace…", icon: icon.addFolder, group: "Machines", keywords: ["folder", "project", "open"], action: "koi::AddWorkspace", menu: { in: "File", title: "Add Workspace…", separated: true }, when: () => hosts().length > 0, run: () => addWorkspace() },
  { id: "palette", title: "Command palette", icon: icon.search, group: "Commands", action: "koi::Palette", handler: "keymap", hidden: true, menu: { in: "View", title: "Command Palette…" }, run: () => togglePalette() },
  { id: "commands", title: "Commands", icon: icon.command, group: "Commands", action: "command::Toggle", handler: "keymap", hidden: true, menu: { in: "View", title: "Commands…" }, run: () => showCommands() },
  { id: "sidebar", title: "Toggle sidebar", icon: icon.sidebar, group: "Commands", keywords: ["hide", "show", "view"], action: "koi::ToggleSidebar", menu: { in: "View", title: "Toggle Sidebar", separated: true }, when: () => !stacked() || atShell(), run: () => toggleSidebar() },
  { id: "previous", title: "Previous session", icon: icon.arrowUp, group: "Commands", keywords: ["up", "go"], action: "koi::PreviousSession", menu: { in: "View", title: "Previous Session" }, run: () => step(-1) },
  { id: "next", title: "Next session", icon: icon.arrowDown, group: "Commands", keywords: ["down", "go"], action: "koi::NextSession", menu: { in: "View", title: "Next Session" }, run: () => step(1) },
  // Side by side the panels are tabs and splits of one tree with the conversation (a panel opens beside it), so there
  // is no dock to show or hide. Stacked they are a page over the conversation, which the keyboard brings up and takes
  // away (empty, with the launcher), as the header's Panels does.
  { id: "panel", title: "Show or hide panels", icon: icon.panelRight, group: "Panels", keywords: ["page", "hide", "show"], action: "koi::TogglePanels", handler: "keymap", when: () => docked() && stacked(), run: () => togglePanels() },
  { id: "split-right", title: "Split right", icon: icon.splitRight, group: "Panels", keywords: ["split", "group", "side", "editor"], action: "koi::SplitRight", handler: "keymap", menu: { in: "View", title: "Split Right", separated: true }, when: splits, run: () => splitShown("right") },
  { id: "split-down", title: "Split down", icon: icon.splitDown, group: "Panels", keywords: ["split", "group", "below", "editor"], menu: { in: "View", title: "Split Down" }, when: splits, run: () => splitShown("down") },
  { id: "move-right", title: "Move tab into a split on the right", icon: icon.splitRight, group: "Panels", keywords: ["split", "group", "move", "editor"], when: () => splits() && activeShares(), run: () => moveToSplit("right") },
  { id: "move-down", title: "Move tab into a split below", icon: icon.splitDown, group: "Panels", keywords: ["split", "group", "move", "editor"], when: () => splits() && activeShares(), run: () => moveToSplit("down") },
  { id: "terminal", title: "Show terminal", icon: icon.terminal, group: "Panels", keywords: ["shell", "console", "panel"], action: "koi::ShowTerminal", handler: "keymap", menu: { in: "View", title: "Show Terminal" }, when: docked, run: () => showTerminal() },
  { id: "changes", title: "Show changes", icon: icon.diff, group: "Panels", keywords: ["diff", "git", "review"], action: "koi::ShowChanges", handler: "keymap", menu: { in: "View", title: "Show Changes" }, when: docked, run: () => openInShown({ kind: "changes" }) },
  { id: "files", title: "Show files", icon: icon.fileTree, group: "Panels", keywords: ["tree", "explorer", "browse"], menu: { in: "View", title: "Show Files" }, when: docked, run: () => openInShown({ kind: "files" }) },
  { id: "new-terminal", title: "New terminal", icon: icon.terminal, group: "Panels", keywords: ["shell", "console"], when: docked, run: () => openInShown({ kind: "terminal", id: newPanelId() }) },
  { id: "browser", title: "Open browser", icon: icon.web, group: "Panels", keywords: ["web", "preview", "page", "localhost"], when: docked, run: () => openInShown({ kind: "browser", url: "", id: newPanelId() }) },
  onSession({
    id: "steps",
    title: "Show or hide this turn's steps",
    icon: icon.plan,
    keywords: ["expand", "collapse", "tools", "work", "worked"],
    action: "koi::ToggleSteps",
    menu: { in: "View", title: "Show or Hide Turn Steps" },
    when: (_, session) => session.hasMessages !== false,
    run: (host, session) => toggleSteps({ host, session: session.id }),
  }),
  onSession({ id: "stop", title: "Stop the agent", icon: icon.stop, keywords: ["cancel", "interrupt"], action: "koi::Stop", menu: { in: "Session", title: "Stop" }, when: (_, session) => busy(session.status), run: (host, session) => host.stop(session.id) }),
  onSession({
    id: "model",
    title: "Change model…",
    icon: icon.model,
    keywords: ["llm"],
    action: "koi::ChooseModel",
    handler: "component",
    keepsOpen: true,
    menu: { in: "Session", title: "Model…", separated: true },
    detail: (_, session) => session.model ?? "Default",
    run: () => chooseModel(),
  }),
  onSession({
    id: "permissions",
    title: "Change permission mode…",
    icon: icon.permissionAuto,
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
    icon: icon.collapseAll,
    keywords: ["summarize", "context", "tokens", "shrink", "clear"],
    menu: { in: "Session", title: "Compact" },
    when: (_, session) => !!agents[session.agent].harness.context?.compact && session.hasMessages !== false && !busy(session.status) && !session.queue.length,
    run: (host, session) => host.compact(session.id).catch((error) => notify(messageOf(error), { tone: "error" })),
  }),
  onSession({
    id: "choose-harness",
    title: "Switch harness…",
    icon: icon.agent,
    keywords: ["agent"],
    keepsOpen: true,
    when: (_, session) => !busy(session.status) && !session.queue.length,
    run: chooseHarness,
  }),
  onSession({ id: "copy-path", title: "Copy workspace path", icon: icon.copy, keywords: ["clipboard", "folder"], menu: { in: "Session", title: "Copy Path", separated: true }, detail: (_, session) => session.workspace, when: (host, session) => !isScratch(host, session.workspace), run: (_, session) => copyPath(session.workspace) }),
  onSession({
    id: "remove-worktree",
    title: "Remove isolated checkout",
    icon: icon.remove,
    keywords: ["worktree", "checkout", "cleanup", "branch"],
    menu: { in: "Session", title: "Remove Isolated Checkout" },
    when: (host) => !!host.worktrees,
    run: async (host, session) => {
      const api = host.worktrees;
      if (!api) return;
      const info = await api.info(session.workspace).catch(() => undefined);
      if (!info) { notify("This session is not in an isolated checkout."); return; }
      const dirty = info.state === "dirty" || info.state === "kept";
      const msg = dirty ? `This checkout has ${info.summary ?? "changes"}. Remove it anyway?` : `Remove clean checkout ${info.path}?`;
      if (!(await confirm("Remove isolated checkout", "Remove", msg, dirty))) return;
      const res = await api.remove(session.workspace, { discard: dirty });
      if (!res.removed) notify(res.reason, { tone: "error" });
      else notify("Isolated checkout removed.");
    },
  }),
  onSession({ id: "share", title: "Share transcript", icon: icon.share, keywords: ["export", "markdown", "send"], menu: { in: "Session", title: "Share…" }, run: (host, session, anchor) => void share(host, session, anchor) }),
  onSession({ id: "export", title: "Export transcript…", icon: icon.exportFile, keywords: ["save", "markdown", "file", "download"], menu: { in: "Session", title: "Export…" }, when: canExport, run: (host, session) => exportSession(host, session) }),
  onSession({ id: "close", title: "Close session", icon: icon.close, run: (host, session) => closeSession(host, session.id) }),
  onSession({ id: "delete", title: "Delete session…", icon: icon.remove, keywords: ["remove"], menu: { in: "Session", title: "Delete…", separated: true }, run: (host, session) => deleteSession(host, session) }),
  { id: "pair", title: "Pair a device…", detail: () => "Show this machine's pairing code", icon: icon.qrCode, group: "Machines", keywords: ["qr", "phone", "code"], when: () => !!pairing(), run: () => pairingDialog.set("code") },
  { id: "add-machine", title: "Add a machine…", icon: icon.add, group: "Machines", keywords: ["connect", "pair", "device", "remote", "ssh", "koi"], when: () => !inPage, run: () => pairingDialog.set("connect") },
  { id: "shortcuts", title: "Keyboard shortcuts", icon: icon.keyboard, group: "Commands", keywords: ["keys", "help"], menu: { in: "Help", title: "Keyboard Shortcuts" }, run: () => openSettings("keyboard") },
];

export const applies = (command: Command) => command.when?.() ?? true;
export const run = (command: Command, anchor?: ViewRef) => (applies(command) ? command.run(anchor) : undefined);
/** The commands of `menu`, in order. */
export const menuOf = (menu: MenuName) => registry.filter((command) => command.menu?.in === menu);
/** The keystrokes Settings › Keyboard lists: each command's that a key runs. */
export const shortcuts = () =>
  registry.flatMap(({ title, action }) => {
    const keys = action ? keysOf(action) : [];
    return keys.length ? [{ label: title, keys }] : [];
  });

for (const command of registry) {
  const { action, handler } = command;
  if (action && handler !== "component") onAction(action, () => void run(command), { menu: menuBar && !!command.menu && handler !== "keymap" });
}
