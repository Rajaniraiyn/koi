// The app's presence outside its window: how many sessions wait on you (an
// approval pending, or a turn that finished unseen), on the app's badge and its
// tray icon; what they are doing, as the main window's progress on Windows'
// taskbar button (and the Dock's icon where nsh draws it); and on macOS a main
// window that hides when closed, so sessions run on, coming back from the Dock
// or the tray. As noop's tray.ts.
import { type Accessor, computed, effect, Notifications } from "nsh";
import { Application, isAvailable as hasWindows, type MenuItem, Tray, Window, type WindowProgress } from "nsh/desktop";
import templateIcon from "../assets/tray.svg";
import colorIcon from "../assets/tray-color.svg";
import type { Host, SessionInfo } from "../host";
import { isUnread } from "./nav";
import { settingsOpen } from "../settings/preferences";
import { mac } from "../lib/platform";


/** The sessions waiting on you across `hosts`: an approval pending, or a turn that finished out of sight (reactive). */
export const waitingCount = (hosts: Host[]) =>
  hosts.reduce((count, host) => count + host.sessions().filter((session) => session.waiting || isUnread(host, session.id)).length, 0);

/** What a session does that the taskbar shows: it waits on an approval, it failed out of sight, it works. */
export type Activity = "approval" | "failed" | "working";
const activityOf = (host: Host, session: SessionInfo): Activity | undefined => {
  if (session.waiting) return "approval";
  if (session.status === "error" && isUnread(host, session.id)) return "failed";
  if (session.status === "submitted" || session.status === "streaming") return "working";
};

/**
 * The taskbar's progress for what the sessions do, the most pressing first: paused (yellow) while one waits on an
 * approval, an error (red) when one failed unseen, indeterminate while any works; none otherwise.
 */
export function progressFor(activities: Activity[]): WindowProgress | null {
  if (activities.includes("approval")) return { state: "paused", value: 1 };
  if (activities.includes("failed")) return { state: "error", value: 1 };
  if (activities.includes("working")) return { state: "indeterminate" };
  return null;
}

/** Brings the main window forward: shown, in front, focused. */
export const showMain = () => Window.get("main")?.focus();

/**
 * The main window's close press on macOS: it hides (Settings, which it owns, closes) and the app keeps running, as
 * a chat app's window does; the Dock icon or the tray shows it again. Command-Q still quits.
 */
export function hideMain() {
  settingsOpen.set(false);
  Window.get("main")?.hide();
}

/** Whether closing the main window hides it instead (`closeOnPress` false): macOS only; Windows and Linux quit. */
export const hidesOnClose = mac;

const plural = (count: number) => (count === 1 ? "1 session waits on you" : `${count} sessions wait on you`);

/**
 * Shows `hosts`' waiting count on the app's badge (macOS's Dock, iOS's home screen, Windows' taskbar, an installed
 * web app; nothing elsewhere) and, on the desktops, beside the tray icon, which brings the main window forward.
 */
export function showPresence(hosts: Accessor<Host[]>) {
  const count = computed(() => waitingCount(hosts()));
  // iOS refuses a badge before the notifications' permission, which `notify.ts` asks for.
  effect(() => void Notifications.setBadge(count()).catch(() => {}));
  if (!hasWindows) return;
  const progress = computed(() => progressFor(hosts().flatMap((host) => host.sessions().flatMap((session) => activityOf(host, session) ?? []))));
  // Set again as the main window opens (`Window.get` follows it).
  effect(() => Window.get("main")?.set({ progress: progress() }));
  Application.on("reopen", showMain);
  const icon = mac ? templateIcon : colorIcon; // macOS draws an SVG as a template, in the menu bar's color
  const menu: MenuItem[] = [{ label: "Show Koi", onSelect: showMain }, { type: "separator" }, { role: "quit", label: "Quit Koi" }];
  effect(() => {
    const waiting = count();
    Tray.set({ icon, tooltip: waiting ? `Koi · ${plural(waiting)}` : "Koi", title: waiting ? [{ text: String(waiting) }] : undefined, onClick: showMain, menu });
  });
}
