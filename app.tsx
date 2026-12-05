// The app: its window and, on macOS, its menus. The window's content is the
// shell (src/components/shell.tsx). On the desktops the app draws its own title
// bar (src/ui/title-bar.tsx), its height from the theme, the system's window
// controls centered in it, over the system's sidebar material where the window
// has one (macOS; Windows 11's Mica Alt). On macOS the commands are in the menu bar too.
// Its presence outside the window (badge, tray, hide on close): src/presence.ts.
import { keymap, mount, platform } from "nsh";
import { Menu, Window } from "nsh/desktop";
import { commands, showCommands, togglePalette } from "./src/components/command-palette";
import { App, material } from "./src/components/shell";
import { hosts } from "./src/machines";
import { hideMain, hidesOnClose, showPresence } from "./src/presence";
import { appBarHeight } from "./src/ui/title-bar";

const mac = platform.os === "macos";

showPresence(hosts);
for (const command of commands) if (command.shortcut) keymap.bind(command.shortcut, () => void command.run());
if (mac) {
  const item = (id: string) => {
    const command = commands.find((each) => each.id === id);
    return command && { label: command.title, shortcut: command.shortcut, onSelect: () => void command.run() };
  };
  Menu.setApplicationMenu([
    { label: "Koi", submenu: [{ role: "about" }, { type: "separator" }, { ...item("settings"), label: "Settings…" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, { type: "separator" }, { role: "quit" }] },
    { label: "File", submenu: [item("new-session"), item("new-scratch"), { type: "separator" }, { role: "close" }] },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    {
      label: "View",
      submenu: [{ label: "Command Palette…", shortcut: "mod+k", onSelect: togglePalette }, { label: "Commands…", shortcut: "mod+shift+p", onSelect: showCommands }, { type: "separator" }, item("sidebar"), item("previous"), item("next"), { type: "separator" }, { role: "toggleFullScreen" }],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
  ]);
}

/**
 * macOS's traffic lights (14 points tall), centered in the bar and as far from the window's left edge as from its top:
 * in the sidebar's row, or in the main pane's corner with the sidebar hidden, as far from the pane's edges.
 */
function trafficLights() {
  const at = (appBarHeight() - 14) / 2;
  return { x: at, y: at };
}

mount(() => (
  <Window
    id="main"
    title="Koi"
    defaultSize={{ width: 1180, height: 760 }}
    minSize={{ width: 640, height: 420 }}
    titleBar={{ style: "hidden", height: appBarHeight(), controlsOffset: mac ? trafficLights() : undefined }}
    backdrop={material ? "sidebar" : undefined}
    closeOnPress={!hidesOnClose}
    onClosePress={hidesOnClose ? hideMain : undefined}
  >
    {App}
  </Window>
));
