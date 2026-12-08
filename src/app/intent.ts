// What something outside the window asks of the app: today "open this session", from a notification press or a
// `koi://session` link. One instance owns the UI (nsh.json `singleInstance`; a notification press only ever reaches the
// process that showed it), so an ask is a typed value, not a call that needs the app ready: it is held while its
// machine or its listing is still on the way (a cold start, a remote machine reconnecting) and replays once they are
// in. The window is brought forward at once, whatever the state it was left in (hidden, minimized), never made anew.
// A session that is not there any more opens its workspace's new conversation, with a quiet notice.
import { effect, signal, UrlScheme, untracked } from "nsh";
import type { Host } from "../host";
import { type SessionTarget, sessionLink, targetOfLink, targetSchema } from "../lib/session-link";
import { notify } from "../ui/toast";
import { isScratch, startIn } from "../sidebar/model";
import { openSession, requested } from "./nav";
import { showMain } from "./presence";

export { type SessionTarget, sessionLink, targetOfLink };

/** A notification's id for `target`: stable per session, so a newer one replaces it, and the press names where to go. */
export const targetId = (target: SessionTarget) => JSON.stringify(target);

/** The session a notification id names; none for one this app did not write. */
export function targetOf(id: string): SessionTarget | undefined {
  try {
    const parsed = targetSchema.safeParse(JSON.parse(id));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** How long an ask waits for its machine to list the session before taking it for gone, as launch waits for the last one. */
const patience = 10_000;

/** What to do with `target` now that `host` (none: not paired or not up yet) is as it is; `patient`: the wait is not over. */
export type Outcome = { kind: "open"; host: Host } | { kind: "wait" } | { kind: "gone"; host?: Host };

export function outcomeOf(target: SessionTarget, host: Host | undefined, patient: boolean): Outcome {
  const sessions = host?.sessions() ?? [];
  if (host && sessions.some((session) => session.id === target.session)) return { kind: "open", host };
  // A machine that is up and lists sessions has listed them all: one not among them is gone. Before that, or while
  // the machine is missing, it may still come.
  const listed = !!host && host.connected?.() !== false && sessions.length > 0;
  return listed || !patient ? { kind: "gone", host } : { kind: "wait" };
}

const patient = signal(false);
let timer: ReturnType<typeof setTimeout> | undefined;

/** Asks the app to open `target`: shows the main window now, and opens the session as soon as it can (`serveIntents`). The latest ask wins. */
export function openRequested(target: SessionTarget) {
  showMain();
  clearTimeout(timer);
  patient.set(true);
  timer = setTimeout(() => patient.set(false), patience);
  requested.set(target);
}

/** The notice, and where the app lands, for a session that is not there: its workspace's new conversation, if it is still listed. */
function gone(target: SessionTarget, host?: Host) {
  if (!host) return notify("That session's machine isn't connected");
  const { workspace } = target;
  if (workspace && (isScratch(host, workspace) || host.workspaces().includes(workspace))) startIn({ host, path: workspace, scratch: isScratch(host, workspace) });
  notify(`That session is no longer on ${host.name}`);
}

/** Opens the sessions that are asked for (`openRequested`) once their machines (`find`) list them, while the caller lives. Call once. */
export function serveIntents(find: (id: string) => Host | undefined) {
  effect(() => {
    const target = requested();
    if (!target) return;
    const outcome = outcomeOf(target, find(target.host), patient());
    if (outcome.kind === "wait") return;
    untracked(() => {
      requested.set(undefined);
      if (outcome.kind === "open") openSession(outcome.host, target.session);
      else gone(target, outcome.host);
    });
  });
  UrlScheme.on("open", ({ url }) => {
    const target = targetOfLink(url);
    if (target) openRequested(target);
  });
}
