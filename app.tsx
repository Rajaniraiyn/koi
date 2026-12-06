// The app: its window and, on macOS, its menus. The window's content is the
// shell (src/components/shell.tsx). On the desktops the app draws its own title
// bar (src/ui/title-bar.tsx), its height from the theme, the system's window
// controls centered in it, over the system's sidebar material where the window
// has one (macOS; Windows 11's Mica Alt). It opens where it was left.
//
// The global commands (the command palette's, `commands`) have one owner each,
// so none runs twice: on macOS the menu bar's items, whose shortcuts choose
// them; elsewhere the keymap. The Session menu lists the palette's entries for
// the session shown, dimmed while there is none; the View menu those for the
// panels of the dock shown (a session's or the draft's). Shortcuts that
// components bind themselves (the palette's Mod+K, the model picker's
// Mod+Shift+M) are shown on their items too: a keystroke goes to a binding
// first and to the menu only when nothing bound it, so it runs once either way.
// Its presence outside the window (badge, tray, taskbar, hide on close): src/presence.ts.
import { effect, mount, platform } from "nsh";
import { Menu, type MenuItem, Window } from "nsh/desktop";
import { commands, type Entry, keys, panelCommands, sessionCommands, showCommands, togglePalette } from "./src/components/command-palette";
import { App, material } from "./src/components/shell";
import { hosts } from "./src/machines";
import { openSettings } from "./src/nav";
import { addWorkspace } from "./src/pages/home";
import { hideMain, hidesOnClose, showPresence } from "./src/presence";
import { hiddenTitleBar } from "./src/ui/title-bar";
import { appKey, composerKey } from "./src/ui/app-keys";

const mac = platform.os === "macos";

showPresence(hosts);

/** A palette entry as a menu item, `label` in the menu's Title Case; dimmed while there is no such entry now. */
function item(entry: Entry | undefined, label: string, shortcut = entry?.shortcut): MenuItem {
  return { label, shortcut, disabled: !entry, onSelect: () => void entry?.run() };
}

/** macOS's menu bar, from the palette's entries: built again as they change (a session shown, one working). */
function menuBar(): MenuItem[] {
  const command = (id: string) => commands.find((each) => each.id === id);
  const session = sessionCommands();
  const ofSession = (id: string, label: string, shortcut?: string) => item(session.find((each) => each.id === id), label, shortcut);
  const panels = panelCommands();
  const ofPanels = (id: string, label: string) => item(panels.find((each) => each.id === id), label);
  return [
    { label: "Koi", submenu: [{ role: "about" }, { type: "separator" }, item(command("settings"), "Settings…"), { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, { type: "separator" }, { role: "quit" }] },
    {
      label: "File",
      submenu: [
        item(command("new-session"), "New Session"),
        item(command("new-scratch"), "New Session Without a Workspace"),
        { type: "separator" },
        { label: "Add Workspace…", shortcut: "mod+o", disabled: !hosts().length, onSelect: addWorkspace },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    {
      label: "View",
      submenu: [
        { label: "Command Palette…", shortcut: keys.palette, onSelect: togglePalette },
        { label: "Commands…", shortcut: keys.commands, onSelect: showCommands },
        { type: "separator" },
        item(command("sidebar"), "Toggle Sidebar"),
        item(command("previous"), "Previous Session"),
        item(command("next"), "Next Session"),
        { type: "separator" },
        ofPanels("panel", "Toggle Side Panel"),
        ofPanels("terminal", "Toggle Bottom Panel"),
        ofPanels("changes", "Show Changes"),
        ofPanels("files", "Show Files"),
        { type: "separator" },
        { role: "toggleFullScreen" },
      ],
    },
    {
      label: "Session",
      submenu: [
        ofSession("stop", "Stop", "mod+."),
        { type: "separator" },
        ofSession("model", "Model…", "mod+shift+m"),
        ofSession("permissions", "Mode…"),
        { type: "separator" },
        ofSession("copy-path", "Copy Path"),
        ofSession("share", "Share…"),
        { type: "separator" },
        ofSession("delete", "Delete…"),
      ],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    // macOS adds its menu search to a menu titled Help.
    { label: "Help", submenu: [{ label: "Keyboard Shortcuts", onSelect: () => openSettings("keyboard") }] },
  ];
}

if (mac) {
  effect(() => Menu.setApplicationMenu(menuBar()));
  // The composer's rich editor keeps keys from the menu bar: there they are bound over it.
  for (const command of commands) if (command.shortcut) composerKey(command.shortcut, () => void command.run());
} else for (const command of commands) if (command.shortcut) appKey(command.shortcut, () => void command.run());

mount(() => (
  <Window
    id="main"
    title="Koi"
    defaultSize={{ width: 1180, height: 760 }}
    minSize={{ width: 640, height: 420 }}
    restoreBounds
    titleBar={hiddenTitleBar()}
    backdrop={material ? "sidebar" : undefined}
    closeOnPress={!hidesOnClose}
    onClosePress={hidesOnClose ? hideMain : undefined}
  >
    {App}
  </Window>
));
