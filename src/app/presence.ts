// The app's presence outside its window: the waiting-sessions count on the badge and tray,
// session activity as taskbar progress, and a main window that hides on close on macOS.
import { type Accessor, computed, effect, Notifications } from "nsh";
import { Application, type MenuItem, Tray, Window, type WindowProgress } from "nsh/desktop";
import templateIcon from "../assets/tray.svg";
import colorIcon from "../assets/tray-color.svg";
import type { Host, SessionInfo } from "../host";
import { isUnread, settingsOpen } from "./nav";
import { conventions, systemWindows } from "../lib/traits";

/** The sessions waiting on you across `hosts`: an approval pending, or a turn that finished out of sight (reactive). */
export const waitingCount = (hosts: Host[]) =>
  hosts.reduce((count, host) => count + host.sessions().filter((session) => session.waiting || isUnread(host, session.id)).length, 0);

/** What a session does that the taskbar shows: it waits on an approval, it failed out of sight, it works. */
type Activity = "approval" | "failed" | "working";
const activityOf = (host: Host, session: SessionInfo): Activity | undefined => {
  if (session.waiting) return "approval";
  if (session.status === "error" && isUnread(host, session.id)) return "failed";
  if (session.status === "submitted" || session.status === "streaming") return "working";
};

/** The taskbar's progress for `activities`, the most pressing first: paused for an approval, error for an unseen failure, indeterminate for work. */
export function progressFor(activities: Activity[]): WindowProgress | null {
  if (activities.includes("approval")) return { state: "paused", value: 1 };
  if (activities.includes("failed")) return { state: "error", value: 1 };
  if (activities.includes("working")) return { state: "indeterminate" };
  return null;
}

/** Whether the main window is on the screen (not hidden by a close on macOS, not minimized), so what it shows can be
 * watched; always where the OS has no windows of the app's own (platform class). Reactive. */
export const mainOnScreen = () => !systemWindows || (Window.get("main")?.state()?.visible ?? true);

/** Brings the main window forward: shown, in front, focused. */
export const showMain = () => Window.get("main")?.focus();

/** The main window's close press on macOS: closes Settings and hides the window; the app keeps running. */
export function hideMain() {
  settingsOpen.set(false);
  Window.get("main")?.hide();
}

/** Whether closing the main window hides it instead of quitting: macOS only. */
export const hidesOnClose = conventions.closeHides;

const plural = (count: number) => (count === 1 ? "1 session waits on you" : `${count} sessions wait on you`);

/** Shows `hosts`' waiting count on the app's badge and, on desktops, the tray icon. */
export function showPresence(hosts: Accessor<Host[]>) {
  const count = computed(() => waitingCount(hosts()));
  // iOS refuses a badge before the notifications' permission, which `notify.ts` asks for.
  effect(() => void Notifications.setBadge(count()).catch(() => {}));
  // Platform class: a tray and window progress belong to the desktops' own windows.
  if (!systemWindows) return;
  const progress = computed(() => progressFor(hosts().flatMap((host) => host.sessions().flatMap((session) => activityOf(host, session) ?? []))));
  effect(() => Window.get("main")?.set({ progress: progress() }));
  Application.on("reopen", showMain);
  const icon = conventions.trayIcon === "template" ? templateIcon : colorIcon; // macOS draws an SVG as a template in the menu bar's color
  const menu: MenuItem[] = [{ label: "Show Koi", onSelect: showMain }, { type: "separator" }, { role: "quit", label: "Quit Koi" }];
  effect(() => {
    const waiting = count();
    Tray.set({ icon, tooltip: waiting ? `Koi · ${plural(waiting)}` : "Koi", title: waiting ? [{ text: String(waiting) }] : undefined, onClick: showMain, menu });
  });
}
