import { isAgent } from "../host/agents";
// Navigation, decided by the room the window has (`stacked()`, src/ui/space.tsx) and the
// services the OS offers (`systemWindows`), never by the device:
// - Stacked (a phone in portrait, a narrow window): one page at a time, the session shown or a draft, with the sessions
//   in a drawer over it (`phone-drawer.tsx`).
// - Side by side (a wide window, a phone in landscape, an unfolded foldable): a hideable sidebar beside the session.
// - Settings: a window of its own where the OS opens windows (the desktops), else pages pushed on `pages`, the app's
//   one stack, whose first page is the shell in either form, so turning the window keeps them.
// Persisted under the Storage keys "collapsed" and "shown".
import { batch, computed, effect, lifecycle, signal, untracked } from "nsh";
import { createNavStack } from "nsh/base";
import { z } from "zod";
import { type Agent, busy, type Host, type SessionInfo } from "../host";
import { persisted } from "../lib/persisted";
import { hostsAgents, systemWindows } from "../lib/traits";
import { closeDrawer } from "../ui/sidebar-layout";
import type { SessionTarget } from "./intent";
import { sessionOf } from "../host/session-table";

/** Settings pages, including the harness directory and individual harness details. */
export type SettingsSection = "general" | "appearance" | "harnesses" | Agent | "devices" | "keyboard" | "usage" | "about";
/** Settings' window selection and the default section when its list opens wide. */
export const settingsSection = signal<SettingsSection>("general");

/** The app's pages: the shell, then Settings' list and the selected section where Settings is not a window. */
export type Route = { name: "home" } | { name: "settings"; section?: SettingsSection };

const home: Route = { name: "home" };
const settingsList: Route = { name: "settings" };
const harnessDirectory: Route = { name: "settings", section: "harnesses" };
export const pages = createNavStack<Route>([home]);
/** The shell's page is on top: nothing pushed over it. Gestures of the shell's own (the sessions drawer's swipe)
 * apply only then, leaving a pushed page's back swipe to the stack. */
export const atHome = () => pages.routes().length === 1;

/** Settings' window is open (where Settings is a window). */
const settingsWindow = signal(false);
const settingsShown = () => (systemWindows ? settingsWindow() : pages.routes().some((route) => route.name === "settings"));

/** Opens Settings (a window where the OS opens windows, else its pages pushed over the shell), at `section` when
 * given, else where it was left. */
export function openSettings(section?: SettingsSection) {
  batch(() => {
    if (section) settingsSection.set(section);
    closeDrawer();
    if (systemWindows) return settingsWindow.set(true);
    const current = untracked(pages.routes).at(-1);
    if (current?.name === "settings" && current.section === section) return;
    const routes = [home, settingsList];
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
  if (untracked(settingsShown)) pages.setRoutes([home]);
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
    closeDrawer();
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
