// The app: its window and, on macOS, its menu bar. The window's content is the
// shell (src/app/shell.tsx). On the desktops the app draws its own title bar
// (src/ui/title-bar.tsx), its height from the theme, the system's window
// controls centered in it, over the system's sidebar material where the window
// has one (macOS; Windows 11's Mica Alt; nsh.json's `window` asks for it as the
// window is made). It opens where it was left.
//
// The menu bar is laid out from the commands' places (src/app/commands.ts,
// which also handles their actions), each with the key the keymap runs it
// with (src/lib/keys.ts): each menu's commands between the system's own
// items, dimmed while they do not apply (no session shown, none working, no
// dock), built again as that changes.
// Its presence outside the window (badge, tray, taskbar, hide on close, quitting while agents work): src/app/presence.ts.
import { effect, mount } from "nsh";
import { Menu, type MenuItem, Window } from "nsh/desktop";
import { applies, menuOf, type MenuName, run } from "./src/app/commands";
import { keyOf } from "./src/lib/keys";
import { App } from "./src/app/shell";
import { hosts } from "./src/app/machines";
import { closePressed, hidesOnClose, showPresence } from "./src/app/presence";
import { hiddenTitleBar } from "./src/ui/title-bar";
import { systemAnswered } from "./src/theme/system";
import { menuBar as hasMenuBar, windowBackdrop } from "./src/lib/traits";

showPresence(hosts);

const separator: MenuItem = { type: "separator" };

/** `menu`'s commands as its items. */
const items = (menu: MenuName): MenuItem[] =>
  menuOf(menu).flatMap((command) => [
    ...(command.menu?.separated ? [separator] : []),
    { label: command.menu?.title, shortcut: command.action && keyOf(command.action), disabled: !applies(command), onSelect: () => void run(command) },
  ]);

/** macOS's menu bar. */
const menuBar = (): MenuItem[] => [
  { label: "Koi", submenu: [{ role: "about" }, separator, ...items("Koi"), separator, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, separator, { role: "quit" }] },
  { label: "File", submenu: [...items("File"), separator, { role: "close" }] },
  { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, separator, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
  { label: "View", submenu: [...items("View"), separator, { role: "toggleFullScreen" }] },
  { label: "Session", submenu: items("Session") },
  { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
  // macOS adds its menu search to a menu titled Help.
  { label: "Help", submenu: items("Help") },
];

if (hasMenuBar) effect(() => Menu.setApplicationMenu(menuBar()));

/** The main window opens at `opens`; it shrinks to a column narrow enough to stack as on a phone. */
const mainSize = { opens: { width: 1180, height: 760 }, least: { width: 360, height: 420 } };

// Mounted once the system told its look (its accent), so the first frame wears it: until then the launch background
// shows (`src/theme/system.ts`).
void systemAnswered.then(() => mount(() => (
  <Window
    id="main"
    title="Koi"
    defaultSize={mainSize.opens}
    minSize={mainSize.least}
    restoreBounds
    titleBar={hiddenTitleBar()}
    backdrop={windowBackdrop}
    closeOnPress={!hidesOnClose()}
    onClosePress={closePressed}
  >
    {App}
  </Window>
)));
