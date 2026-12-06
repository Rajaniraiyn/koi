// What this device is, once for the whole app: its idiom, its input, and what
// its system offers. Every module asks here rather than reading `platform`
// itself, so a platform's behaviour is decided in one place (and modules that
// import each other's flags no longer import each other).
import { platform } from "nsh";

export const { os } = platform;
export const mac = os === "macos";
export const windows = os === "windows";
export const linux = os === "linux";
export const web = os === "web";
export const ios = os === "ios";
export const android = os === "android";
/** iOS and Android: their idioms (sheets, haptics, the system's menus for pickers). */
export const mobile = ios || android;

export const phone = platform.idiom === "phone";
/** A terminal (the TUI target): characters for icons, no blur, no pointer hover. */
export const terminal = platform.idiom === "terminal";
/** A touch screen (phones, tablets; not a terminal, nor Mac Catalyst's Mac idiom): 44-point rows and targets. */
export const touch = !platform.desktop && platform.idiom !== "mac";
/** A pointer that hovers: hover states, tooltips and controls revealed under it only here. */
export const pointer = !touch && !terminal;

/** Desktops and terminals run agents; phones, tablets and browsers only drive other machines. */
export const runsAgents = platform.desktop && !web;
/** Desktop apps (not the web, phones or tablets): windows of their own, the last session reopened. */
export const desktopApp = platform.desktop && !web;

/** The main pane floats as an island on the window's base, inset from its edges: everywhere but phones and terminals. */
export const island = !phone && !terminal;
/** The window has the system's sidebar material behind it (macOS's, Windows 11's Mica Alt). */
export const material = mac || windows;
/** Haptic feedback exists: only on iOS and Android. */
export const haptics = mobile;
/** How dragging a list puts the keyboard away: following the finger on iOS, as Messages; at once on Android. */
export const keyboardDismissMode = ios ? "interactive" : android ? "on-drag" : undefined;
