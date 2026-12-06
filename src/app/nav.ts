// Navigation, and the sidebar's layout. Phones: one stack whose first page is
// the session shown (or a new session's draft), as chat apps open, the
// sessions in a drawer from the leading edge, Settings' pages pushed over it.
// Desktops, tablets and the web: a sidebar that hides, beside one session at a
// time, as T3 Code and noop show threads (no tabs: the sidebar is the list of
// what is open, Mod+Shift+[ and ] step through it); Settings in a window of
// its own (`shell.tsx`). What this device keeps between launches (the
// sidebar's width and whether it shows, the workspaces folded shut, the session
// shown last on a desktop) is `persisted` under the Storage keys "sidebar",
// "collapsed" and "shown".
import { computed, effect, lifecycle, signal, token, untracked, windowSize } from "nsh";
import { createNavStack } from "nsh/base";
import { z } from "zod";
import type { Agent, Host, SessionInfo } from "../host";
import { persisted } from "../lib/persisted";
import { desktopApp, phone } from "../lib/platform";

/** Settings shown in the main pane (desktops) or pushed as a page (phones). */
export const settingsOpen = signal(false);

/** Settings' pages: Providers has one per agent. */
export type SettingsSection = "general" | "appearance" | Agent | "devices" | "keyboard" | "about";
/** The page the desktop's Settings shows. */
export const settingsSection = signal<SettingsSection>("general");

export type Route = { name: "home" } | { name: "settings"; section?: SettingsSection };

export const sidebar = createNavStack<Route>([{ name: "home" }]);

/** The session shown; none: the new-session draft. */
export const shown = signal<{ host: Host; id: string }>();
export const isOpen = (host: Host, id: string) => shown()?.host === host && shown()?.id === id;
/** The session shown with its info, once its machine lists it. */
export function shownSession(): { host: Host; session: SessionInfo } | undefined {
  const at = shown();
  const session = at?.host.sessions().find((each) => each.id === at.id);
  return at && session ? { host: at.host, session } : undefined;
}

/** A session or a workspace by its machine (its id, which a rename or a second machine of the same name leaves alone), as one key. */
export const placeKey = (host: Host, id: string) => `${host.id}\n${id}`;

/** Sessions that finished while you looked elsewhere: a dot in the sidebar until opened. */
const unread = signal<string[]>([]);
export const isUnread = (host: Host, id: string) => unread().includes(placeKey(host, id));
const markRead = (host: Host, id: string) => unread.update((all) => all.filter((key) => key !== placeKey(host, id)));

/** Marks `host`'s sessions unread when a turn ends out of sight (another session shown, or the window hidden or minimized), while the calling component lives. */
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
  // Coming back to the window (shown again from the Dock or the tray) reads the session it shows.
  effect(() => {
    const open = shown();
    if (open?.host === host && lifecycle() !== "background") markRead(host, open.id);
  });
}

export function openSession(host: Host, id: string) {
  settingsOpen.set(false);
  // The session shown already stays as it is (its scroll, its composer's focus).
  if (!isOpen(host, id)) shown.set({ host, id });
  markRead(host, id);
  closeDrawer();
}

export function closeSession(host: Host, id: string) {
  if (isOpen(host, id)) shown.set(undefined);
}

/**
 * Opens Settings: its window on the desktops, a page pushed over the session on phones; at `section` when given (a
 * provider's page, Devices), else where it was left.
 */
export function openSettings(section?: SettingsSection) {
  if (section) settingsSection.set(section);
  settingsOpen.set(true);
  if (phone) sidebar.setRoutes(section ? [{ name: "home" }, { name: "settings" }, { name: "settings", section }] : [{ name: "home" }, { name: "settings" }]);
  closeDrawer();
}
// Closed from its own page (its back or close), a phone goes back to the session.
effect(() => {
  if (phone && !settingsOpen() && sidebar.routes().at(-1)?.name === "settings") sidebar.setRoutes([{ name: "home" }]);
});

/** The session shown last, by its machine's id: desktops (not the web, nor phones and tablets) reopen it, as T3 Code and noop do. */
const lastShown = persisted<{ host: string; id: string } | null>("shown", null, z.object({ host: z.string(), id: z.string() }).nullable());
/** How long a launch waits for the machine of the session shown last to list it. */
const reopenWait = 10_000;

/**
 * On desktops, keeps the session shown, and on launch shows it again once its machine lists it; when it is gone (or
 * its machine does not come), the draft stays. Something opened meanwhile wins. Call once, as the app starts.
 */
let reopening = false;
export function reopenLastSession(hostById: (id: string) => Host | undefined) {
  if (!desktopApp || reopening) return;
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
export const sidebarShown = () => current().shown;
export const sidebarWidth = () => current().width ?? token("sidebar-width");

/** The least width a session's pane reads at beside the sidebar: a composer and a line of the conversation. */
const paneMin = 480;
/**
 * Below this width the window has no room for the sidebar beside a session (T3 Code's `collapseOnResize`): its
 * smallest width and the pane's, so a half-screen tile (Hyprland's, Windows' snap) keeps it. Narrower, it hides,
 * and Mod+B lays it over the session as a drawer until a row is chosen. Wider again, it comes back as it was.
 */
const narrowWidth = () => token("sidebar-min") + paneMin;
export const narrow = computed(() => !phone && windowSize().width < narrowWidth());
/** The sidebar laid over the session: a narrow window's, a phone's. */
export const drawerOpen = signal(false);
export const closeDrawer = () => drawerOpen.set(false);
effect(() => (narrow(), closeDrawer()));
/** Whether the sidebar is beside the session now (not hidden, not collapsed by a narrow window). */
export const sidebarDocked = () => sidebarShown() && !narrow();
/** The sidebar is a drawer over the session (a phone, a narrow window), not beside it. */
export const drawer = () => phone || narrow();

/** Shows or hides the sidebar, at once. */
const setSidebarShown = (shown: boolean) => layout.update((was) => ({ ...was, shown }));
export const toggleSidebar = () => (drawer() ? drawerOpen.set(!drawerOpen()) : setSidebarShown(!sidebarShown()));

/**
 * A drag of the sidebar's edge, as VS Code's: it follows within the theme's range; dragged below half its smallest
 * width it snaps shut, and dragged back out past that it opens at its smallest and follows again. Kept when the drag ends.
 */
export function dragSidebar() {
  const start = sidebarShown() ? sidebarWidth() : 0;
  return {
    move(dx: number) {
      const width = start + dx;
      const min = token("sidebar-min");
      const open = width >= min / 2;
      dragged.set({ shown: open, width: open ? Math.min(Math.max(width, min), token("sidebar-max")) : untracked(current).width });
    },
    end() {
      const last = dragged();
      dragged.set(undefined);
      if (last) layout.set(last);
    },
  };
}

/** The machine whose folders the picker shows, while it is open. */
export const picking = signal<Host>();
/** The pairing dialog open: this machine's code, or adding a machine (a Koi by its code, an SSH machine). */
export const pairingDialog = signal<"code" | "connect">();
