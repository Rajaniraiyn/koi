// Notifications for a machine's sessions: when one needs an approval, or
// finishes while you look elsewhere. Pressing one opens the session.
import { effect, lifecycle, Notifications, platform } from "nsh";
import { Haptics } from "nsh/mobile";
import type { Host, SessionInfo } from "./host";
import { hostNamed } from "./machines";
import { isOpen, openSession } from "./nav";
import { notifyOn } from "./settings";

let asked = false;

Notifications.on("press", ({ id }) => {
  const [hostName, session] = id.split("\n");
  const host = hostNamed(hostName);
  if (host && session) openSession(host, session);
});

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
  if (!platform.desktop) Haptics.notification(session.status === "error" ? "error" : session.waiting ? "warning" : "success");
  if (!show) return;
  if (!asked) (asked = true), await Notifications.requestPermission();
  if ((await Notifications.permission()) !== "granted") return;
  await Notifications.show({ id: `${host.name}\n${session.id}`, title: session.title, body: `${what} · ${host.name}` });
}
