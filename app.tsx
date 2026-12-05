// The app: its window and, on macOS, its menus. The window's content is the
// shell (src/components/shell.tsx). On the desktops the app draws its own title
// bar, one row with the window's controls at the platform's height, over the
// system's sidebar material where the window has one (macOS; Windows 11's Mica
// Alt). On macOS the commands are in the menu bar too.
import { keymap, mount, platform } from "nsh";
import { Menu, Window } from "nsh/desktop";
import { commands, showCommands, togglePalette } from "./src/components/command-palette";
import { App, material } from "./src/components/shell";

const mac = platform.os === "macos";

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

mount(() => (
  <Window
    id="main"
    title="Koi"
    defaultSize={{ width: 1180, height: 760 }}
    minSize={{ width: 640, height: 420 }}
    // The app's own title bar, one row with the window's controls, at the platform's height (macOS: its unified
    // toolbar's, the traffic lights centered in it; Windows and GTK: their own).
    titleBar={mac ? { style: "hidden", height: 52 } : { style: "hidden" }}
    backdrop={material ? "sidebar" : undefined}
  >
    {App}
  </Window>
));
