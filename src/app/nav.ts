// Navigation and the sidebar's layout, decided by the room the window has (`stacked()`, src/ui/space.tsx) and the
// services the OS offers (`systemWindows`), never by the device:
// - Stacked (a phone in portrait, a narrow window): one page at a time, the session shown or a draft, with the sessions
//   in a drawer over it (`phone-drawer.tsx`).
// - Side by side (a wide window, a phone in landscape, an unfolded foldable): a hideable sidebar beside the session.
// - Settings: a window of its own where the OS opens windows (the desktops), else pages pushed on `pages`, the app's
//   one stack, whose first page is the shell in either form, so turning the window keeps them.
// Persisted under the Storage keys "sidebar", "collapsed" and "shown".
import { effect, lifecycle, signal, token, untracked } from "nsh";
import { createNavStack } from "nsh/base";
import { z } from "zod";
import type { Agent, Host, SessionInfo } from "../host";
import { persisted } from "../lib/persisted";
import { hostsAgents, systemWindows } from "../lib/traits";
import { glide } from "../ui/motion";
import { stacked } from "../ui/space";

/** Settings' pages: Providers has one per agent. */
export type SettingsSection = "general" | "appearance" | Agent | "devices" | "keyboard" | "about";
/** The page Settings shows beside its list of pages (its window, or its page where there is room for both). */
export const settingsSection = signal<SettingsSection>("general");

/** The app's pages: the shell, then Settings' pages over it where Settings is not a window. `section` names the one
 * page a route shows; without it the route is Settings' list (stacked) or its list beside `settingsSection`. */
export type Route = { name: "home" } | { name: "settings"; section?: SettingsSection };

export const pages = createNavStack<Route>([{ name: "home" }]);
/** The shell's page is on top: nothing pushed over it. Gestures of the shell's own (the sessions drawer's swipe)
 * apply only then, leaving a pushed page's back swipe to the stack. */
export const atHome = () => pages.routes().length === 1;

/** Settings' window is open (where Settings is a window). */
const settingsWindow = signal(false);
const settingsShown = () => (systemWindows ? settingsWindow() : pages.routes().some((route) => route.name === "settings"));

/** Opens Settings (a window where the OS opens windows, else its pages pushed over the shell), at `section` when
 * given, else where it was left. */
export function openSettings(section?: SettingsSection) {
  if (section) settingsSection.set(section);
  closeDrawer();
  if (systemWindows) return settingsWindow.set(true);
  const list: Route = { name: "settings" };
  // Stacked, a section is a page over the list; side by side the list shows it beside itself.
  pages.setRoutes(section && untracked(stacked) ? [{ name: "home" }, list, { name: "settings", section }] : [{ name: "home" }, list]);
}

/** Closes Settings: its window, or its pages. */
export function closeSettings() {
  if (systemWindows) return settingsWindow.set(false);
  if (untracked(settingsShown)) pages.setRoutes([{ name: "home" }]);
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
export function shownSession(): { host: Host; session: SessionInfo } | undefined {
  const at = shown();
  const session = at?.host.sessions().find((each) => each.id === at.id);
  return at && session ? { host: at.host, session } : undefined;
}

/** A session or workspace keyed by its machine's id (stable across renames and same-named machines). */
export const placeKey = (host: Host, id: string) => `${host.id}\n${id}`;

/** Sessions that finished while you looked elsewhere: a dot in the sidebar until opened. */
const unread = signal<string[]>([]);
export const isUnread = (host: Host, id: string) => unread().includes(placeKey(host, id));
const markRead = (host: Host, id: string) => unread.update((all) => all.filter((key) => key !== placeKey(host, id)));

/** Marks `host`'s sessions unread when a turn ends out of sight, while the calling component lives. */
export function watchUnread(host: Host) {
  let before = new Map<string, SessionInfo>();
  effect(() => {
    const now = new Map(host.sessions().map((session) => [session.id, session]));
    for (const [id, session] of now) {
      const was = before.get(id);
      const ended = was && (was.status === "streaming" || was.status === "submitted") && (session.status === "ready" || session.status === "error");
      const seen = isOpen(host, id) && lifecycle() !== "background";
      if (ended && !seen && !isUnread(host, id)) unread.update((all) => [...all, placeKey(host, id)]);
    }
    before = now;
  });
  // Coming back to the window reads the session it shows.
  effect(() => {
    const open = shown();
    if (open?.host === host && lifecycle() !== "background") markRead(host, open.id);
  });
}

export function openSession(host: Host, id: string) {
  closeSettings();
  // The session shown already stays as it is (its scroll, its composer's focus).
  if (!isOpen(host, id)) shown.set({ host, id });
  opening.set(undefined);
  markRead(host, id);
  closeDrawer();
}

export function closeSession(host: Host, id: string) {
  if (isOpen(host, id)) shown.set(undefined);
}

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
        if (open || !last) return waiting.set(false);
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

/** The desktop's sidebar: shown (Mod+B) and the width the user gave it (until then the theme's). */
const layout = persisted<{ shown: boolean; width?: number }>("sidebar", { shown: true }, z.object({ shown: z.boolean(), width: z.number().optional() }));
/** The layout while its edge is dragged: kept once the drag ends. */
const dragged = signal<{ shown: boolean; width?: number }>();
const current = () => dragged() ?? layout();
const sidebarShown = () => current().shown;
export const sidebarWidth = () => current().width ?? token("sidebar-width");

/** The sessions over the page, stacked: the drawer is open. */
export const drawerOpen = signal(false);
export const closeDrawer = () => drawerOpen.set(false);
/** The drawer's next change is a keystroke's (Mod+B, Escape): it shows or goes at once, as nothing a key does waits on
 * motion. The drawer reads it with the change and clears it. */
export const drawerKeyed = signal(false);
const keyDrawer = (open: boolean) => {
  drawerKeyed.set(true);
  drawerOpen.set(open);
};
/** Escape over the drawer: shut at once. */
export const escapeDrawer = () => keyDrawer(false);
// The drawer belongs to the stacked layout: a window that widens shuts it, and a narrowed one starts shut.
effect(() => (stacked(), untracked(closeDrawer)));
/** Whether the sidebar is beside the session now (side by side, and not hidden). */
export const sidebarDocked = () => sidebarShown() && !stacked();
/** The sidebar is a drawer over the session (stacked), not beside it. */
export const drawer = () => stacked();

/** Shows or hides the sidebar, at once: a keystroke's (Mod+B, the palette, the menu bar), which never waits on motion. */
const setSidebarShown = (shown: boolean) => layout.update((was) => ({ ...was, shown }));
export const toggleSidebar = () => (drawer() ? keyDrawer(!drawerOpen()) : setSidebarShown(!sidebarShown()));
/** Shows or hides the sidebar from its button: docked, the pane glides over to the new edge as the sidebar fades in
 * or out where it stands (`glide`); stacked, the drawer slides as under the finger. */
export const pressSidebar = () => (drawer() ? drawerOpen.set(!drawerOpen()) : glide(toggleSidebar));

/** A drag of the sidebar's edge: follows within the theme's range, snaps shut below half its smallest width and open
 * again past it. Kept when it ends. The edge follows the pointer 1:1; only the snap glides, since there the sidebar's
 * frame jumps by its whole smallest width while the pointer moves a step. */
export function dragSidebar() {
  const start = sidebarShown() ? sidebarWidth() : 0;
  return {
    move(dx: number) {
      const width = start + dx;
      const min = token("sidebar-min");
      const open = width >= min / 2;
      const next = { shown: open, width: open ? Math.min(Math.max(width, min), token("sidebar-max")) : untracked(current).width };
      if (open === untracked(current).shown) dragged.set(next);
      else glide(() => dragged.set(next));
    },
    end() {
      const last = dragged();
      dragged.set(undefined);
      if (last) layout.set(last);
    },
  };
}

/** The sidebar back at the theme's width (a double press on its edge). */
export const resetSidebar = () => layout.set({ shown: true });
/** The sidebar's edge moved by `dx` at once (a screen reader's adjust), as a drag that ends there would. */
export function nudgeSidebar(dx: number) {
  const drag = dragSidebar();
  drag.move(dx);
  drag.end();
}

/** The machine whose folders the picker shows, while it is open. */
export const picking = signal<Host>();
/** The pairing dialog open: this machine's code, or adding a machine (a Koi by its code, an SSH machine). */
export const pairingDialog = signal<"code" | "connect">();
