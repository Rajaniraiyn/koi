// Notifications for a session that needs an approval or finishes while you look elsewhere.
// Pressing one opens the session. What else the event plays (a haptic in front, the Dock's bounce or the taskbar's
// flash, a sound) is `feedback.ts`'s to decide: this module says what happened.
import { effect, lifecycle, Notifications, untracked } from "nsh";
import type { Host, SessionInfo } from "../host";
import { targetId, targetOf, openRequested } from "./intent";
import { inView } from "./nav";
import { mainOnScreen, showMain } from "./presence";
import { notifyOn } from "../theme/preferences";
import { feedback } from "../ui/feedback";

/**
 * Asks for the permission in context, once: when a turn starts (what it finishes is what a notification says) or a
 * notify setting is switched on; never as one is about to show, over whatever the user is doing.
 */
export async function askToNotify() {
  const { finished, approval } = notifyOn();
  if ((finished || approval) && (await Notifications.permission()) === "default") await Notifications.requestPermission();
}

/** Brings the main window forward and opens the session that notification `id` (`targetId`) names, as soon as it can be
 * (`intent.ts`); one this app did not write only brings the window forward. */
export function openNotified(id: string) {
  const target = targetOf(id);
  if (target) openRequested(target);
  else showMain();
}
Notifications.on("press", ({ id }) => openNotified(id));

/** Notifies of `host`'s sessions' changes while the calling component lives. */
export function watchSessions(host: Host) {
  let before = new Map<string, SessionInfo>();
  effect(() => {
    const now = new Map(host.sessions().map((session) => [session.id, session]));
    // Only the listing's changes count; where the user is looking is read as one comes.
    untracked(() => {
      for (const [id, session] of now) {
        const was = before.get(id);
        if (!was) continue;
        // On screen: Koi in front, its main window shown (a minimized or hidden one shows nothing), the session open.
        const watching = lifecycle() === "active" && mainOnScreen() && inView(host, id);
        const { finished, approval } = notifyOn();
        if (session.status === "streaming" && was.status !== "streaming" && lifecycle() === "active") void askToNotify();
        if (session.waiting && !was.waiting) {
          feedback.approvalNeeded({ watching });
          void notify(host, session, "Needs approval", approval, watching);
        } else if (was.status === "streaming" && session.status === "ready") {
          feedback.turnFinished({ watching });
          void notify(host, session, "Finished", finished, watching);
        } else if (session.status === "error" && was.status !== "error") {
          feedback.turnFailed({ watching });
          void notify(host, session, "Stopped with an error", finished, watching);
        }
      }
    });
    before = now;
  });
}

/** `wanted`: the user's notify setting for this event; `watching`: the session is on screen in the app in front. */
async function notify(host: Host, session: SessionInfo, what: string, wanted: boolean, watching: boolean) {
  if (!wanted || watching) return;
  if ((await Notifications.permission()) !== "granted") return;
  await Notifications.show({ id: targetId({ host: host.id, session: session.id, workspace: session.workspace }), title: session.title, body: `${what} · ${host.name}` });
}
