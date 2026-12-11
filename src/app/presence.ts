// The app's presence outside its window: the waiting-sessions count on the badge and tray, session activity as taskbar
// progress, a main window that hides on close on macOS (and, opted in, in the tray elsewhere), and opening at login.
import { type Accessor, computed, effect, Notifications, signal } from "nsh";
import { AlertDialog } from "nsh/base";
import { Application, type MenuItem, Tray, Window, type WindowProgress } from "nsh/desktop";
import templateIcon from "../assets/tray.svg";
import colorIcon from "../assets/tray-color.svg";
import { KeepAwake } from "koi-awake";
import { busy, type Host, type SessionInfo } from "../host";
import { isUnread, settingsOpen } from "./nav";
import { z } from "zod";
import { messageOf } from "../lib/errors";
import { persisted } from "../lib/persisted";
import { conventions, systemWindows } from "../lib/traits";
import { notify } from "../ui/toast";

/** The sessions waiting on you across `hosts`: an approval pending, or a turn that finished out of sight (reactive). */
export function waitingCount(hosts: Host[]) {
  let count = 0;
  // One pass with a set's lookup for each (`isUnread`), no list built.
  for (const host of hosts) for (const session of host.sessions()) if (session.waiting || isUnread(host, session.id)) count++;
  return count;
}

/** What a session does that the taskbar shows: it waits on an approval, it failed out of sight, it works. */
type Activity = "approval" | "failed" | "working";
const activityOf = (host: Host, session: SessionInfo): Activity | undefined => {
  if (session.waiting) return "approval";
  if (session.status === "error" && isUnread(host, session.id)) return "failed";
  if (busy(session.status)) return "working";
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

/** Hides the main window as its close press does on macOS (and in the tray): Settings closes; the app keeps running. */
function hideMain() {
  settingsOpen.set(false);
  Window.get("main")?.hide();
}

/** Where closing the last window quits the app (Windows, Linux), Koi can stay in the tray instead, its agents working and
 * its pairing server up so a paired phone keeps its host; macOS keeps an app running in the Dock of its own accord. */
export const offersTray = systemWindows && !conventions.closeHides;

/** Opt-in (Settings, General): closing the main window leaves Koi running in the tray. The window hides rather than
 * closes, so what it watches while open (notifications, unread sessions) goes on and it comes back as it was. */
export const keepInTray = persisted("keepInTray", false, z.boolean());

/** Whether closing the main window hides it instead of quitting: macOS's convention, elsewhere while kept in the tray. Reactive. */
export const hidesOnClose = () => conventions.closeHides || (offersTray && keepInTray());

/** The agents working on this machine, which quitting stops (`askBeforeQuitting`); none until it is called. */
// Held in an object: a signal reads a function given it as its initializer, and a function set as an update.
const counted = signal<{ working: Accessor<number> }>({ working: () => 0 });
const working = () => counted().working();

/** Whether the main window's close press closes it at once: not while it hides instead (`hidesOnClose`), and not while
 * closing it would quit with agents working (Windows and Linux quit as their last window closes), so the press can ask
 * first (`closePressed`). Reactive. */
export const closesAtOnce = () => !hidesOnClose() && !working();

/** The main window's close press: hides it while `hidesOnClose`; otherwise, while it waited (`closesAtOnce`), it is a
 * quit, which asks first as the Quit key's does. */
export function closePressed() {
  if (hidesOnClose()) hideMain();
  else if (working()) void requestQuit();
}

/** Quitting ends the agents working on this machine (they run as the app's children): while `working()` counts any, a
 * quit (its key, the menu, the tray's, closing the last window where that quits, and on macOS and Windows a logout or
 * shutdown) asks first, in the system's own alert over the window brought forward. An alert that cannot show lets the quit go on. Call once. */
export function askBeforeQuitting(count: Accessor<number>) {
  // Platform class: on the web leaving the page is the request, and the agents are not the page's.
  if (!systemWindows) return;
  counted.set({ working: count });
  Application.on("quitRequest", () => void requestQuit(true));
  Application.setQuitRequestOptions({ system: true });
}

/** A quit the user asked for: at once when no agent works, else once the user confirms. `pending`: the platform's quit
 * request, which a declined confirmation cancels. */
async function requestQuit(pending = false) {
  const count = working();
  if (!count || (await confirmQuit(count))) Application.quit();
  else if (pending) Application.cancelQuitRequest();
}

async function confirmQuit(count: number) {
  showMain();
  const { action } = await AlertDialog.show({
    title: "Quit Koi?",
    description: count === 1 ? "An agent is still working. Quitting stops it." : `${count} agents are still working. Quitting stops them.`,
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "quit", label: "Quit", role: "destructive" },
    ],
  }).catch(() => ({ action: "quit" }));
  return action === "quit";
}

/** Opening Koi at login, as the system has it: read now (the user may have changed it in the system's settings since),
 * and again after each change. Where Koi cannot open at login (`nsh run`), it stays off and a change says why. */
export function launchAtLogin() {
  const on = signal(false);
  const read = () => Application.launchAtLogin().then(on.set, () => on.set(false));
  void read();
  const set = (enabled: boolean) => void Application.setLaunchAtLogin(enabled).catch((error: unknown) => notify(messageOf(error), { tone: "error" })).then(read);
  return { on: () => on(), set };
}

const plural = (count: number) => (count === 1 ? "1 session waits on you" : `${count} sessions wait on you`);

/** Shows `hosts`' waiting count on the app's badge and, on desktops, the tray icon. */
export function showPresence(hosts: Accessor<Host[]>) {
  const count = computed(() => waitingCount(hosts()));
  // iOS refuses a badge before the notifications' permission, which `notify.ts` asks for.
  effect(() => void Notifications.setBadge(count()).catch(() => {}));
  // A turn under way keeps the device from sleeping on its own, on every platform that has a hold (the foreground only, on
  // the phones); an approval waiting does not.
  const working = computed(() => hosts().some((host) => host.sessions().some((session) => busy(session.status))));
  effect(() => KeepAwake.set(working()));
  // Platform class: a tray and window progress belong to the desktops' own windows.
  if (!systemWindows) return;
  const progress = computed(() => progressFor(hosts().flatMap((host) => host.sessions().flatMap((session) => activityOf(host, session) ?? []))), {
    equals: (a, b) => a?.state === b?.state && a?.value === b?.value,
  });
  effect(() => Window.get("main")?.set({ progress: progress() }));
  Application.on("reopen", showMain);
  const icon = conventions.trayIcon === "template" ? templateIcon : colorIcon; // macOS draws an SVG as a template in the menu bar's color
  const menu: MenuItem[] = [{ label: "Show Koi", onSelect: showMain }, { type: "separator" }, { role: "quit", label: "Quit Koi" }];
  effect(() => {
    const waiting = count();
    Tray.set({ icon, tooltip: waiting ? `Koi · ${plural(waiting)}` : "Koi", title: waiting ? [{ text: String(waiting) }] : undefined, onClick: showMain, menu });
  });
}
