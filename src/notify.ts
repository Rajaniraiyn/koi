// Notifications for a machine's sessions: when one needs an approval, or
// finishes while you look elsewhere. Pressing one opens the session. On an
// iPhone, iPad or Android device (not a phone's browser, nor a desktop) each
// also plays the haptic of how it ended: an error's, a wait's (an approval),
// else success's.
import { effect, lifecycle, Notifications, platform } from "nsh";
import { Haptics } from "nsh/mobile";
import type { Host, SessionInfo } from "./host";
import { hostNamed } from "./machines";
import { isOpen, openSession } from "./nav";
import { showMain } from "./presence";
import { notifyOn } from "./settings";

/** Where there are haptics to play: iOS and Android themselves (a browser on a phone has none, nor has a Mac). */
const haptics = platform.os === "ios" || platform.os === "android";

let asked = false;

/**
 * What pressing the notification `id` does: the main window shows and takes the focus (hidden since its close on
 * macOS, else behind other windows), and the session opens in it. nsh 0.8.1 on Linux also presents its own hidden
 * host window, an empty one, before the app hears the press (`nsh-platform-linux`'s `notifications::invoked`).
 */
export function openNotified(id: string) {
  const [hostName, session] = id.split("\n");
  const host = hostNamed(hostName);
  showMain();
  if (host && session) openSession(host, session);
}
Notifications.on("press", ({ id }) => openNotified(id));

/** Watches `host`'s sessions while the calling component lives. */
export function watchSessions(host: Host) {
  let before = new Map<string, SessionInfo>();
  effect(() => {
    const now = new Map(host.sessions().map((session) => [session.id, session]));
    for (const [id, session] of now) {
      const was = before.get(id);
      if (!was) continue;
      const watching = lifecycle() === "active" && isOpen(host, id);
      const { finished, approval } = notifyOn();
      if (session.waiting && !was.waiting) notify(host, session, "Needs approval", approval && !watching);
      else if (was.status === "streaming" && session.status === "ready" && !watching) notify(host, session, "Finished", finished);
      else if (session.status === "error" && was.status !== "error" && !watching) notify(host, session, "Stopped with an error", finished);
    }
    before = now;
  });
}

async function notify(host: Host, session: SessionInfo, what: string, show: boolean) {
  if (haptics) Haptics.notification(session.status === "error" ? "error" : session.waiting ? "warning" : "success");
  if (!show) return;
  if (!asked) (asked = true), await Notifications.requestPermission();
  if ((await Notifications.permission()) !== "granted") return;
  await Notifications.show({ id: `${host.name}\n${session.id}`, title: session.title, body: `${what} · ${host.name}` });
}
