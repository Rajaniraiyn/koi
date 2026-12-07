// The app: its window and, on macOS, its menu bar. The window's content is the
// shell (src/app/shell.tsx). On the desktops the app draws its own title bar
// (src/ui/title-bar.tsx), its height from the theme, the system's window
// controls centered in it, over the system's sidebar material where the window
// has one (macOS; Windows 11's Mica Alt; nsh.json's `window` asks for it as the
// window is made). It opens where it was left.
//
// The menu bar is laid out from the commands' places (src/app/commands.ts,
// which also binds their keystrokes): each menu's commands between the
// system's own items, dimmed while they do not apply (no session shown, none
// working, no dock), built again as that changes.
// Its presence outside the window (badge, tray, taskbar, hide on close): src/app/presence.ts.
import { effect, mount } from "nsh";
import { Menu, type MenuItem, Window } from "nsh/desktop";
import { applies, menuOf, type MenuName, run } from "./src/app/commands";
import { App } from "./src/app/shell";
import { hosts } from "./src/app/machines";
import { hideMain, hidesOnClose, showPresence } from "./src/app/presence";
import { hiddenTitleBar } from "./src/ui/title-bar";
import { menuBar as hasMenuBar, windowMaterial } from "./src/lib/traits";

showPresence(hosts);

const separator: MenuItem = { type: "separator" };

/** `menu`'s commands as its items. */
const items = (menu: MenuName): MenuItem[] =>
  menuOf(menu).flatMap((command) => [
    ...(command.menu?.separated ? [separator] : []),
    { label: command.menu?.title, shortcut: command.shortcut, disabled: !applies(command), onSelect: () => void run(command) },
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

mount(() => (
  <Window
    id="main"
    title="Koi"
    defaultSize={mainSize.opens}
    minSize={mainSize.least}
    restoreBounds
    titleBar={hiddenTitleBar()}
    // nsh.json's `window.backdrop` makes the window with it: Windows composes a window for its Mica only as it is made,
    // so this prop alone came too late and the main window stayed opaque. Here it keeps it, or drops it where the OS
    // has no sidebar material.
    backdrop={windowMaterial ? "sidebar" : "none"}
    closeOnPress={!hidesOnClose}
    onClosePress={hidesOnClose ? hideMain : undefined}
  >
    {App}
  </Window>
));
