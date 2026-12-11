import { isAgent } from "../host/agents";
// Navigation, decided by the room the window has (`stacked()`, src/ui/space.tsx) and the
// services the OS offers (`systemWindows`), never by the device:
// - Stacked (a phone in portrait, a narrow window): the platform's navigation. The sessions list is the stack's root page
//   and the session is pushed on it as one constant `session` route, so the swipe back (UIKit's interactive pop,
//   Android's predictive back) reveals the list, mounted as it was. Choosing a session is `shown.set(id)` plus one push;
//   switching while on the session pushes nothing, it is a data swap.
// - Side by side (a wide window, a phone in landscape, an unfolded foldable): one page, the same `session` route, with
//   the sidebar beside the conversation. The conversation lives in that one page in either room, so crossing the line
//   adds or drops the list's page under it and never builds the conversation again.
// - Settings: a window of its own where the OS opens windows (the desktops), else pages pushed on `pages`, the app's
//   one stack, whose first page is the shell in either form (the session over it, stacked), so turning the window keeps
//   them.
// - The panels page (stacked): one more constant route pushed on the session, so the system's back and Android's
//   predictive back close it natively. Its content is data (`panels/phone.tsx`: the dock owns which panels are open and
//   which shows); the route says only that the page is up.
// Persisted under the Storage keys "collapsed" and "shown".
import { batch, computed, effect, lifecycle, signal, untracked } from "nsh";
import { createNavStack } from "nsh/base";
import { z } from "zod";
import { type Agent, busy, type Host, type SessionInfo } from "../host";
import { persisted } from "../lib/persisted";
import { hostsAgents, systemWindows } from "../lib/traits";
import { stacked } from "../ui/space";
import type { SessionTarget } from "./intent";
import { sessionOf } from "../host/session-table";

/** Settings pages, including the harness directory and individual harness details. */
export type SettingsSection = "general" | "appearance" | "harnesses" | Agent | "devices" | "keyboard" | "usage" | "about";
/** Settings' window selection and the default section when its list opens wide. */
export const settingsSection = signal<SettingsSection>("general");

/** The app's pages, each a constant value (a route is a kind, never an instance): `home` is the sessions list stacked
 * and the shell side by side; `session` the conversation pushed on the list (stacked only); `panels` the conversation's
 * panels pushed on the session (stacked only); `settings` its list and the selected section, whose `section` is the
 * page's data. */
export type Route = { name: "home" } | { name: "session" } | { name: "panels" } | { name: "settings"; section?: SettingsSection };

const home: Route = { name: "home" };
const session: Route = { name: "session" };
const panels: Route = { name: "panels" };
const settingsList: Route = { name: "settings" };
const harnessDirectory: Route = { name: "settings", section: "harnesses" };
export const pages = createNavStack<Route>(untracked(stacked) ? [home, session] : [session]);
const top = () => pages.routes().at(-1);
/** The conversation's page is on top. Its own gestures (the panels' page) apply only then, leaving a pushed page's back
 * swipe to the stack. */
export const atHome = () => top()?.name === "session";
/** The shell's own pages (the list and the session) are on top, not Settings'. */
export const atShell = () => top()?.name !== "settings";
/** The sessions list is up: stacked, the root page on top, the session under it or not pushed yet. */
export const sessionsUp = () => stacked() && top()?.name === "home";
/** The panels' page is in the stack: stacked, over the session. */
export const panelsUp = computed(() => pages.routes().some((route) => route.name === "panels"));

/** The next change is a keystroke's (Mod+B, Escape): the page comes or goes at once, as nothing a key does waits on
 * motion. The session page reads it as it is made (`animation`). */
export const quick = signal(false);
function quickly(change: () => void, instantly: boolean) {
  if (!instantly) return change();
  quick.set(true);
  change();
  setTimeout(() => quick.set(false));
}

/** Sets the stack's pages to `routes`, as one push when the session is all that is added to the list. */
function setPages(routes: Route[]) {
  const now = untracked(pages.routes);
  if (now.length === routes.length && now.every((route, at) => route === routes[at])) return;
  if (now.length === 1 && now[0] === home && routes.length === 2 && routes[1] === session) pages.push(session);
  else pages.setRoutes(routes);
}
/** The shell's pages: the session, on the list where the room is stacked. */
const shellPages = (): Route[] => (untracked(stacked) ? [home, session] : [session]);
/** The pages under Settings' own: the shell's, wherever it was left. */
const withoutSettings = () => untracked(pages.routes).filter((route) => route.name !== "settings");

/** Shows the session (stacked: pushes it on the list, once; shown already, nothing; Settings' pages close). */
export function showSession(instantly = false) {
  quickly(() => setPages(shellPages()), instantly);
}
/** Shows the sessions list (stacked: pops the session, and the panels over it, which the swipe back does too). */
export function showSessions(instantly = false) {
  if (!untracked(stacked)) return;
  const now = untracked(top)?.name;
  if (now === "session" || now === "panels") quickly(() => pages.pop(now === "panels" ? 2 : 1), instantly);
}
/** Brings the panels' page up over the session (stacked, the session on top; up already, nothing). */
export function showPanels() {
  if (untracked(stacked) && untracked(top)?.name === "session") pages.push(panels);
}
/** Takes the panels' page away, back to the session (the system's back does too). */
export function hidePanels() {
  if (untracked(top)?.name === "panels") pages.pop();
}
/** The sessions list and the session take turns (Mod+B, the sessions button, stacked). */
export const toggleSessions = (instantly = false) => (untracked(sessionsUp) ? showSession(instantly) : showSessions(instantly));

// The room decides the pages: turning a phone or resizing a window past the line puts the list under the session or takes
// it away, at once and never twice, with the session's page (and the conversation in it) staying as it is.
effect(() => {
  const room = stacked();
  untracked(() => {
    const now = pages.routes();
    if (room === now.includes(home)) return;
    const settings = now.filter((route) => route.name === "settings");
    quickly(() => pages.setRoutes(room ? [home, session, ...settings] : [session, ...settings]), true);
  });
});

/** Settings' window is open (where Settings is a window). */
const settingsWindow = signal(false);
const settingsShown = () => (systemWindows ? settingsWindow() : pages.routes().some((route) => route.name === "settings"));

/** Opens Settings (a window where the OS opens windows, else its pages pushed over the shell), at `section` when
 * given, else where it was left. */
export function openSettings(section?: SettingsSection) {
  batch(() => {
    if (section) settingsSection.set(section);
    if (systemWindows) return settingsWindow.set(true);
    const current = untracked(pages.routes).at(-1);
    if (current?.name === "settings" && current.section === section) return;
    const routes = [...withoutSettings(), settingsList];
    if (section === "harnesses") routes.push(harnessDirectory);
    else if (section) {
      if (isAgent(section)) routes.push(harnessDirectory);
      routes.push({ name: "settings", section });
    }
    pages.setRoutes(routes);
  });
}

/** Closes Settings: its window, or its pages. */
export function closeSettings() {
  if (systemWindows) return settingsWindow.set(false);
  if (untracked(settingsShown)) pages.setRoutes(withoutSettings());
}

/** Whether Settings shows; `set` opens or closes it. */
export const settingsOpen = Object.assign(settingsShown, { set: (open: boolean) => (open ? openSettings() : closeSettings()) });

/** The session shown; none: the new-session draft. */
export const shown = signal<{ host: Host; id: string }>();
export const isOpen = (host: Host, id: string) => shown()?.host === host && shown()?.id === id;
/** The session a draft is starting, which it opens once its first prompt is sent: already in view, so a turn that ends
 * before then (a quick one on a far machine) is seen, not notified. */
export const opening = signal<{ host: Host; id: string }>();
/** Whether the session is shown, or being opened from the draft shown. */
export const inView = (host: Host, id: string) => isOpen(host, id) || (opening()?.host === host && opening()?.id === id);
/** The session shown with its info, once its machine lists it. */
export const shownSession = computed(
  (): { host: Host; session: SessionInfo } | undefined => {
    const at = shown();
    const session = at && sessionOf(at.host, at.id);
    return at && session ? { host: at.host, session } : undefined;
  },
  { equals: (a, b) => a?.host === b?.host && a?.session === b?.session },
);

/** A session or workspace keyed by its machine's id (stable across renames and same-named machines). */
export const placeKey = (host: Host, id: string) => `${host.id}\n${id}`;

/** Sessions that finished while you looked elsewhere: a dot in the sidebar until opened. */
const unread = signal<ReadonlySet<string>>(new Set());
/** Whether `id` finished unseen: a set's lookup, whatever the number of sessions listed. */
export const isUnread = (host: Host, id: string) => unread().has(placeKey(host, id));
const markRead = (host: Host, id: string) => {
  const key = placeKey(host, id);
  unread.update((all) => {
    if (!all.has(key)) return all;
    const next = new Set(all);
    next.delete(key);
    return next;
  });
};

/** Marks `host`'s sessions unread when a turn ends out of sight, while the calling component lives. */
export function watchUnread(host: Host) {
  let before = new Map<string, SessionInfo>();
  effect(() => {
    const now = new Map(host.sessions().map((session) => [session.id, session]));
    // Only the listing's changes count; what is seen is read as one ends.
    untracked(() => {
      for (const [id, session] of now) {
        const was = before.get(id);
        const ended = was && busy(was.status) && (session.status === "ready" || session.status === "error");
        const seen = isOpen(host, id) && lifecycle() !== "background";
        if (ended && !seen && !isUnread(host, id)) unread.update((all) => new Set(all).add(placeKey(host, id)));
      }
    });
    before = now;
  });
  // Coming back to the window reads the session it shows.
  effect(() => {
    const open = shown();
    if (open?.host === host && lifecycle() !== "background") markRead(host, open.id);
  });
}

export function openSession(host: Host, id: string) {
  batch(() => {
    closeSettings();
    // The session shown already stays as it is (its scroll, its composer's focus).
    if (!untracked(() => isOpen(host, id))) shown.set({ host, id });
    opening.set(undefined);
    markRead(host, id);
    showSession();
  });
}

export function closeSession(host: Host, id: string) {
  if (isOpen(host, id)) shown.set(undefined);
}

/** A session something outside the window asked for (a notification press, a link) that is not open yet: its machine or
 * its listing may still be on the way. `intent.ts` opens it once they are; a launch's reopening of the last session yields to it. */
export const requested = signal<SessionTarget>();

/** The session shown last, by its machine's id; reopened where agents run (the desktops). */
const lastShown = persisted<{ host: string; id: string } | null>("shown", null, z.object({ host: z.string(), id: z.string() }).nullable());
/** How long a launch waits for the machine of the session shown last to list it. */
const reopenWait = 10_000;

let reopening = false;
/** Where agents run, remembers the session shown and reopens it at launch once its machine lists it. Something opened meanwhile wins. Call once. */
export function reopenLastSession(hostById: (id: string) => Host | undefined) {
  if (!hostsAgents || reopening) return;
  reopening = true;
  void lastShown.loaded.then(() => {
    const last = untracked(lastShown);
    const waiting = signal(!!last);
    if (last) setTimeout(() => waiting.set(false), reopenWait);
    effect(() => {
      const open = shown();
      if (waiting()) {
        if (open || !last || requested()) return waiting.set(false);
        const host = hostById(last.host);
        if (host?.sessions().some((session) => session.id === last.id)) untracked(() => (waiting.set(false), openSession(host, last.id)));
        return;
      }
      untracked(() => lastShown.set(open ? { host: open.host.id, id: open.id } : null));
    });
  });
}

/** What the sidebar's search field holds: sessions whose title has it. */
export const search = signal("");

/** Workspaces folded shut in the sidebar, by machine and path (`placeKey`). */
const collapsed = persisted<string[]>("collapsed", [], z.array(z.string()));
export const isCollapsed = (key: string) => collapsed().includes(key);
export const toggleCollapsed = (key: string) => collapsed.update((all) => (all.includes(key) ? all.filter((other) => other !== key) : [...all, key]));

/** The machine whose folders the picker shows, while it is open. */
export const picking = signal<Host>();
/** The pairing dialog open: this machine's code, or adding a machine (a Koi by its code, an SSH machine). */
export const pairingDialog = signal<"code" | "connect">();
