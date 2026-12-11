// What the platform is and offers, decided once: the only module that reads `platform`.
// Koi decides on three separate axes and never on the device: the room it has (`src/ui/space.tsx`), the input in use
// (`src/lib/input.ts`), and what this module holds: the renderer, the OS's real services and materials, and its
// conventions. A phone can run a desktop session (DeX) and a laptop can have a touch screen, so nothing here says how
// big a screen is or which input drives it.
import { platform } from "nsh";
import type { Backdrop } from "nsh/desktop";

export type Os = typeof platform.os;
export const os: Os = platform.os;

/**
 * The OS family whose type scale and conventions apply (`src/theme/tokens.ts`): the desktops' (and a browser in
 * the desktop idiom, and terminals), iOS's (Mac Catalyst included), Android's, or `touch`, a browser that reports a
 * phone or tablet idiom and has no OS conventions of its own. It picks fonts and conventions, never target sizes:
 * those follow the input in use.
 */
export type Family = "desktop" | "ios" | "android" | "touch";
export const family: Family = platform.select<Family>({ ios: "ios", android: "android", mobile: "touch", default: "desktop" }) ?? "desktop";

// The renderer.

/** A terminal draws on a grid of character cells: no radii, blur, shadows or icon glyphs; keyboard first. */
export const cells = platform.idiom === "terminal";

// Services: what the platform really offers, not what a screen size suggests.

/** The OS opens windows of the app's own (Settings in its own window, the last session reopened) and has the window
 * and menu APIs of `nsh/desktop` (its `isAvailable`): the desktop OSes, not a browser or a terminal. Read this, never
 * `isAvailable`, so this module stays the one that knows the platform. */
export const systemWindows = platform.desktop && os !== "web" && !cells;
/** This machine runs agents and terminals of its own: the desktop OSes, in a window or a terminal. Phones, tablets and
 * browsers drive other machines. */
export const hostsAgents = platform.desktop && os !== "web";
/** The app is a page in a browser: its URL, its tab title, its origin. */
export const inPage = os === "web";
/** The browser keeps Mod chords (Mod+N, Mod+L, …), so the app's take Alt instead. */
export const browserChords = inPage;
/** The OS has a menu bar the app fills (macOS). */
export const menuBar = os === "macos";
/** This device's name as the OS reports it, to label the machine the app runs on. */
export const deviceName = platform.name;
/** A phone's or tablet's OS (iOS, Android), whatever its window holds: it has a camera and drives other machines. */
export const handheld = os === "ios" || os === "android";
/** UIKit gives the window's size classes (iOS and iPadOS, not Mac Catalyst): the room follows them where they decide
 * (`src/ui/space.tsx`), so Koi's compact agrees with the system's own adaptive presentations. */
export const uiKitSizeClasses = os === "ios" && !platform.catalyst;
/** The OS resizes the window for the soft keyboard (Android's `adjustResize`) rather than drawing the keyboard over it
 * (iOS): the window's height shrinks as the keyboard rises, so it is no measure of the room the app has. */
export const keyboardResizesWindow = os === "android";
/** Haptic feedback exists (iOS and Android; a touch laptop has none). */
export const haptics = platform.select({ ios: true, android: true, default: false }) ?? false;

// Materials: what surfaces can be made of here (`src/ui/material.tsx` draws them).

const major = Number.parseInt(platform.version, 10) || 0;

/** Liquid Glass draws: iOS 26 and macOS 26 and later. */
export const glass = (os === "ios" || os === "macos") && major >= 26;
/** The OS draws a surface of its own behind a view (macOS's NSVisualEffectView). */
export const visualEffects = os === "macos";
/** Surfaces are bounded by Material's elevation, not a hairline (Android). */
export const elevation = os === "android";
/** Bottom sheets are opaque, Material's surface container (Android): a sheet's popup draws no backdrop blur there, so
 * the translucent sheet material would show the page through it. */
export const opaqueSheets = os === "android";
/** A backdrop blur draws: not in a terminal, not on Linux (GTK), not on Android before API 31. */
export const blurs = !cells && os !== "linux" && !(os === "android" && major < 31);
/** A backdrop blur draws under an anchored overlay (a menu, a popover, a select's list, a tooltip): not on Windows,
 * where nsh draws each one in a popup window of its own, see-through around it, so the blur reads nothing and the
 * translucent fill shows the app and desktop through it unblurred. There they are Fluent's fallback for acrylic: the
 * solid fill. NSH gap, longbridge/nsh#5557 (filed 2026-12-11): popup windows take no system backdrop (Acrylic) yet;
 * once they do, give anchored overlays the system material and drop this. */
export const overlaysBlur = blurs && os !== "windows";
/** Backdrop blurs take a mask (a progressive blur from layers): not on Windows. */
export const masksBlur = blurs && os !== "windows";
/**
 * The system material every window of Koi's is made of, showing wherever the app draws nothing (the window's ground:
 * the band, the sidebar, the gaps between islands), as the OS's own apps wear it: Windows 11's Mica (`window`, Task
 * Manager's and Settings'; `sidebar` would be Mica Alt, darker and more opaque), macOS's sidebar material (its
 * `window` is the plain window background). None where the OS has no window material (GTK, terminals, phones).
 */
export const windowBackdrop: Backdrop = os === "windows" ? "window" : os === "macos" ? "sidebar" : "none";
/** The window's ground is the system's material (`windowBackdrop`), else the theme's sidebar color. */
const windowMaterial = windowBackdrop !== "none";
/** The window's ground as a class: clear over the system's material, else the sidebar's color. */
export const groundClass = windowMaterial ? "bg-transparent" : "bg-sidebar";
/** Rounded surfaces take continuous corners, whose curvature eases into the edges, as Apple's own (macOS, iOS); the
 * other OSes round circularly (`ui/scale.ts` `corners`). */
export const continuousCorners = os === "macos" || os === "ios";

// Conventions: how this OS does a thing every OS does. One table, so a screen asks "what is the back icon here" rather
// than "is this iOS".

interface Conventions {
  /** The back button's glyph: iOS's chevron, Material's arrow. */
  backIcon: "chevron" | "arrow";
  /** A bar's title: centered on iOS (and macOS sheets), at the start elsewhere. */
  titleAlign: "center" | "start";
  /** A sheet's or panel's dismiss control: iOS's text "Done", a close icon elsewhere. */
  dismiss: "done" | "close";
  /** Pages open with a large title that shrinks as they scroll (iOS). */
  largeTitles: boolean;
  /** How a short choice (the model picker) is offered: the system's own menu (iOS), else the app's popover or sheet. */
  picker: "system" | "drawn";
  /** What a right click on an item opens: the OS's own context menu where it sits with the app (macOS, Windows, in a
   * window of their own), the app's drawn menu elsewhere (GTK's would not wear the app's theme; a terminal or a browser
   * has no system menus). */
  contextMenu: "system" | "drawn";
  /** Where transient notices appear: Material's snackbar at the bottom, a banner from the top elsewhere. */
  toast: "bottom" | "top";
  /** A dialog's buttons: the primary last (macOS, iOS, GNOME, Android) or first (Windows). */
  dialogButtons: "primary-last" | "primary-first";
  /** The tray icon: macOS draws a template in the menu bar's color; others take the colored icon. */
  trayIcon: "template" | "color";
  /** Closing the main window hides it and the app keeps running (macOS). */
  closeHides: boolean;
  /** Settings' window opens where the user left it (macOS's settings windows keep their frame); elsewhere a dialog opens
   * at its own size, centered on its owner. */
  dialogRemembers: boolean;
  /** How dragging a list puts the soft keyboard away: following the finger (iOS, as Messages), at once (Android). */
  keyboardDismiss?: "interactive" | "on-drag";
  /** An overflow menu's icon: Material's and GNOME's vertical dots, Apple's and Windows' horizontal ones. */
  overflowIcon: "horizontal" | "vertical";
  /** The command that shows a file in its folder, by the file manager's name: Finder, Explorer, else the desktop's. */
  revealLabel: string;
  /** How a window shows it has lost the focus (OS axis; the focus itself is state, `windowActive()` in
   * ui/title-bar.tsx): macOS grays its title and its bars' glyphs, GNOME (libadwaita's backdrop) fades its header bar's
   * content, Windows grays only the caption's title; phones and pages have no window of the app's to dim. */
  inactiveWindow: "chrome" | "title" | "none";
  /** How a settings page groups its rows (`settings/parts.tsx`): iOS's inset grouped cards, Material's full-bleed
   * `plain` list, else Koi's own boxed groups (rows parted by hairlines), whose edge follows the OS: a fill without a
   * border on macOS (`plates`, as its grouped forms), a hairline border elsewhere (`boxed`). */
  settingsGroups: "inset" | "plain" | "plates" | "boxed";
  /** Which controls the OS draws itself, through `nsh-system-controls` (it renders nothing elsewhere): UIKit's switch
   * and segmented control on iOS, AppKit's on macOS, and on Android the framework's switch drawn as Material 3's (its
   * touch, drag, motion and TalkBack the system's; Material 3's segmented button lives in the Material Components
   * library, so Koi draws that one). Koi draws its own on Windows (Win32 has neither, and WinUI's would need a XAML
   * island over Koi's drawing), Linux (GTK's wear the GTK theme, not Koi's), the web and terminals.
   * docs/native-controls.md maps every control to each OS. */
  systemControls: { switch: boolean; segmented: boolean };
  /** Which feedback a press, a toggle or a snap has here (`ui/feedback.ts`): Android's own haptics and click, under
   * its own settings (`system`); iOS's haptics under the finger (`haptics`); the Force Touch trackpad's (`trackpad`,
   * macOS); else none (`none`). */
  pressFeedback: "system" | "haptics" | "trackpad" | "none";
}

const common: Conventions = {
  backIcon: "arrow",
  titleAlign: "start",
  dismiss: "close",
  largeTitles: false,
  picker: "drawn",
  contextMenu: "drawn",
  toast: "top",
  dialogButtons: "primary-last",
  trayIcon: "color",
  closeHides: false,
  dialogRemembers: false,
  overflowIcon: "horizontal",
  revealLabel: "Open Containing Folder",
  inactiveWindow: "none",
  settingsGroups: "boxed",
  systemControls: { switch: false, segmented: false },
  pressFeedback: "none",
};

export const conventions: Conventions = {
  ...common,
  ...platform.select<Partial<Conventions>>({
    ios: { backIcon: "chevron", titleAlign: "center", dismiss: "done", largeTitles: true, picker: "system", keyboardDismiss: "interactive", settingsGroups: "inset", systemControls: { switch: true, segmented: true }, pressFeedback: "haptics" },
    android: { toast: "bottom", keyboardDismiss: "on-drag", overflowIcon: "vertical", settingsGroups: "plain", systemControls: { switch: !cells, segmented: false }, pressFeedback: "system" },
    macos: {
      backIcon: "chevron",
      trayIcon: "template",
      contextMenu: systemWindows ? "system" : "drawn",
      closeHides: true,
      dialogRemembers: true,
      revealLabel: "Show in Finder",
      inactiveWindow: systemWindows ? "chrome" : "none",
      settingsGroups: "plates",
      // A terminal on a Mac draws cells, where AppKit shows nothing.
      systemControls: { switch: !cells, segmented: !cells },
      pressFeedback: "trackpad",
    },
    windows: {
      dialogButtons: "primary-first",
      contextMenu: systemWindows ? "system" : "drawn",
      revealLabel: "Show in Explorer",
      inactiveWindow: systemWindows ? "title" : "none",
    },
    linux: { overflowIcon: "vertical", inactiveWindow: systemWindows ? "chrome" : "none" },
    default: {},
  }),
};

/** The input this platform most likely starts with, before any event says otherwise (`src/lib/input.ts` follows the
 * actual events from there): touch where the platform is not a desktop (phones, tablets, Mac Catalyst's iPad idiom),
 * a mouse elsewhere. Mac Catalyst's Mac idiom drives a pointer. */
export const likelyPointer: "touch" | "mouse" = !platform.desktop && platform.idiom !== "mac" ? "touch" : "mouse";
/** Whether a hardware keyboard is the likely default: desktops and desktop-idiom browsers. */
export const likelyKeyboard = platform.desktop;

