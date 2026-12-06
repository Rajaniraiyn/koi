// Notifications for a session that needs an approval or finishes while you look elsewhere.
// Pressing one opens the session. Two more signals, each on its own axis (platform class), each only for an event the
// user's notify settings ask for: a haptic where the device has them, only while the app is in front (a buzz from the
// background says nothing the notification does not), and on the desktops an attention request (the Dock's bounce,
// the taskbar's flash) while Koi's window is not the focused one.
import { effect, lifecycle, Notifications } from "nsh";
import { Window } from "nsh/desktop";
import { Haptics } from "nsh/mobile";
import type { Host, SessionInfo } from "../host";
import { hostById } from "../sync/machines";
import { inView, openSession } from "./nav";
import { showMain } from "./presence";
import { notifyOn } from "../settings/preferences";
import { haptics, systemWindows } from "../lib/traits";

/**
 * Asks for the permission in context, once: when a turn starts (what it finishes is what a notification says) or a
 * notify setting is switched on; never as one is about to show, over whatever the user is doing.
 */
export async function askToNotify() {
  const { finished, approval } = notifyOn();
  if ((finished || approval) && (await Notifications.permission()) === "default") await Notifications.requestPermission();
}

/** Shows the main window and opens the session that notification `id` ("machine\nsession") names. */
export function openNotified(id: string) {
  const [machine, session] = id.split("\n");
  const host = hostById(machine);
  showMain();
  if (host && session) openSession(host, session);
}
Notifications.on("press", ({ id }) => openNotified(id));

/** Notifies of `host`'s sessions' changes while the calling component lives. */
export function watchSessions(host: Host) {
  let before = new Map<string, SessionInfo>();
  effect(() => {
    const now = new Map(host.sessions().map((session) => [session.id, session]));
    for (const [id, session] of now) {
      const was = before.get(id);
      if (!was) continue;
      const watching = lifecycle() === "active" && inView(host, id);
      const { finished, approval } = notifyOn();
      if (session.status === "streaming" && was.status !== "streaming" && lifecycle() === "active") void askToNotify();
      if (session.waiting && !was.waiting) notify(host, session, "Needs approval", approval, watching);
      else if (was.status === "streaming" && session.status === "ready" && !watching) notify(host, session, "Finished", finished, watching);
      else if (session.status === "error" && was.status !== "error" && !watching) notify(host, session, "Stopped with an error", finished, watching);
    }
    before = now;
  });
}

/** `wanted`: the user's notify setting for this event; `watching`: the session is on screen in the app in front. */
async function notify(host: Host, session: SessionInfo, what: string, wanted: boolean, watching: boolean) {
  if (!wanted) return;
  if (haptics && lifecycle() === "active") Haptics.notification(session.status === "error" ? "error" : session.waiting ? "warning" : "success");
  if (systemWindows) {
    const main = Window.get("main");
    if (main && !main.state()?.focused) main.requestAttention();
  }
  if (watching) return;
  if ((await Notifications.permission()) !== "granted") return;
  await Notifications.show({ id: `${host.id}\n${session.id}`, title: session.title, body: `${what} · ${host.name}` });
}
