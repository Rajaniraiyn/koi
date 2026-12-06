// Navigation. Phones: one stack whose first page is the session shown (or a new
// session's draft), as chat apps open, the sessions in a drawer from the leading
// edge, Settings' pages pushed over it. Desktops, tablets and the web: a sidebar
// that hides, beside one session at a time, as T3 Code and noop show threads (no
// tabs: the sidebar is the list of what is open, Mod+Shift+[ and ] step through
// it); Settings in a window of its own (`shell.tsx`). Desktops reopen the
// session shown last.
import { computed, effect, lifecycle, platform, signal, Storage, token, untracked, windowSize } from "nsh";
import { createNavStack } from "nsh/base";
import type { Host, SessionInfo } from "./host";
import { settingsOpen, type SettingsSection, settingsSection } from "./settings";

export type Route = { name: "home" } | { name: "settings"; section?: SettingsSection };

export const phone = platform.idiom === "phone";
/** A touch screen (phones, tablets; not a terminal, nor Mac Catalyst's Mac idiom): 44-point rows and targets. */
export const touch = !platform.desktop && platform.idiom !== "mac";
export const sidebar = createNavStack<Route>([{ name: "home" }]);
/** How dragging a list puts the keyboard away: following the finger on iOS, as Messages; at once on Android. */
export const keyboardDismissMode = platform.os === "ios" ? "interactive" : platform.os === "android" ? "on-drag" : undefined;

/** The session shown; none: the new-session draft. */
export const shown = signal<{ host: Host; id: string }>();
export const isOpen = (host: Host, id: string) => shown()?.host === host && shown()?.id === id;
/** The session shown with its info, once its machine lists it. */
export function shownSession(): { host: Host; session: SessionInfo } | undefined {
  const at = shown();
  const session = at?.host.sessions().find((each) => each.id === at.id);
  return at && session ? { host: at.host, session } : undefined;
}

const sessionKey = (host: Host, id: string) => `${host.name}\n${id}`;

/** Sessions that finished while you looked elsewhere: a dot in the sidebar until opened. */
const unread = signal<string[]>([]);
export const isUnread = (host: Host, id: string) => unread().includes(sessionKey(host, id));

/** Marks `host`'s sessions unread when a turn ends out of sight (another session shown, or the window hidden or minimized), while the calling component lives. */
export function watchUnread(host: Host) {
  let before = new Map<string, SessionInfo>();
  effect(() => {
    const now = new Map(host.sessions().map((session) => [session.id, session]));
    for (const [id, session] of now) {
      const was = before.get(id);
      const ended = was && (was.status === "streaming" || was.status === "submitted") && (session.status === "ready" || session.status === "error");
      const seen = isOpen(host, id) && lifecycle() !== "background";
      if (ended && !seen && !isUnread(host, id)) unread.update((all) => [...all, sessionKey(host, id)]);
    }
    before = now;
  });
  // Coming back to the window (shown again from the Dock or the tray) reads the session it shows.
  effect(() => {
    const open = shown();
    if (open?.host === host && lifecycle() !== "background") unread.update((all) => all.filter((key) => key !== sessionKey(host, open.id)));
  });
}

export function openSession(host: Host, id: string) {
  settingsOpen.set(false);
  // The session shown already stays as it is (its scroll, its composer's focus).
  if (!isOpen(host, id)) shown.set({ host, id });
  unread.update((all) => all.filter((key) => key !== sessionKey(host, id)));
  closeDrawer();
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

export function closeSession(host: Host, id: string) {
  if (isOpen(host, id)) shown.set(undefined);
}

/** Desktops (not the web, nor phones and tablets) reopen the session shown last, as T3 Code and noop do. */
const reopens = platform.desktop && platform.os !== "web";
/** How long a launch waits for the machine of the session shown last to list it. */
const reopenWait = 10_000;

/**
 * On desktops, keeps the session shown (its machine's name and its id) in Storage, and on launch shows it again once
 * its machine lists it; when it is gone (or its machine does not come), the draft stays. Call once, as the app starts.
 */
let reopening = false;
export function reopenLastSession(hostNamed: (name: string) => Host | undefined) {
  if (!reopens || reopening) return;
  reopening = true;
  void Storage.getItem("shown").then((saved) => {
    const last: unknown = saved ? JSON.parse(saved) : undefined;
    const waiting = signal(isShownSession(last));
    if (untracked(waiting)) setTimeout(() => waiting.set(false), reopenWait);
    effect(() => {
      const open = shown();
      if (waiting()) {
        // Something opened meanwhile wins; else the session, once its machine lists it.
        if (open || !isShownSession(last)) return waiting.set(false);
        const host = hostNamed(last.host);
        if (host?.sessions().some((session) => session.id === last.id)) untracked(() => (waiting.set(false), openSession(host, last.id)));
        return;
      }
      void (open ? Storage.setItem("shown", JSON.stringify({ host: open.host.name, id: open.id })) : Storage.removeItem("shown"));
    });
  });
}
const isShownSession = (value: unknown): value is { host: string; id: string } =>
  typeof value === "object" && value !== null && "host" in value && "id" in value && typeof value.host === "string" && typeof value.id === "string";

/** What the sidebar's search field holds: sessions whose title has it. */
export const search = signal("");

/** The desktop's sidebar: shown (Mod+B) and its width, kept between launches. */
export const sidebarShown = signal(true);
/** The least width a session's pane reads at beside the sidebar: a composer and a line of the conversation. */
const paneMin = 480;
/**
 * Below this width the window has no room for the sidebar beside a session (T3 Code's `collapseOnResize`): its
 * smallest width and the pane's, so a half-screen tile (Hyprland's, Windows' snap) keeps it. Narrower, it hides,
 * and Mod+B lays it over the session as a drawer until a row is chosen. Wider again, it comes back as it was.
 */
export const narrowWidth = () => token("sidebar-min") + paneMin;
export const narrow = computed(() => !phone && windowSize().width < narrowWidth());
/** The sidebar laid over the session: a narrow window's, a phone's. */
export const drawerOpen = signal(false);
export const closeDrawer = () => drawerOpen.set(false);
effect(() => (narrow(), closeDrawer()));
/** Whether the sidebar is beside the session now (not hidden, not collapsed by a narrow window). */
export const sidebarDocked = () => sidebarShown() && !narrow();
/** The width the user gave it, kept between launches; until then the theme's. */
const chosenWidth = signal<number>();
export const sidebarWidth = () => chosenWidth() ?? token("sidebar-width");
Storage.getItem("sidebar").then((saved) => {
  const { shown, width } = saved ? JSON.parse(saved) : {};
  if (typeof shown === "boolean") sidebarShown.set(shown);
  if (typeof width === "number") chosenWidth.set(width);
});
const saveSidebar = () => void Storage.setItem("sidebar", JSON.stringify({ shown: sidebarShown(), width: sidebarWidth() }));

/** Shows or hides the sidebar, at once. */
export function setSidebarShown(shown: boolean) {
  sidebarShown.set(shown);
  saveSidebar();
}
/** The sidebar is a drawer over the session (a phone, a narrow window), not beside it. */
export const drawer = () => phone || narrow();
export const toggleSidebar = () => (drawer() ? drawerOpen.set(!drawerOpen()) : setSidebarShown(!sidebarShown()));

/**
 * A drag of the sidebar's edge, as VS Code's: it follows within range; dragged below half its smallest width it snaps
 * shut, and dragged back out past that it opens at its smallest and follows again. Kept when the drag ends.
 */
export function dragSidebar() {
  const start = sidebarShown() ? sidebarWidth() : 0;
  return {
    move(dx: number) {
      const width = start + dx;
      // The theme's range: below half its smallest it snaps shut, and opens again as the drag comes back.
      const min = token("sidebar-min");
      const open = width >= min / 2;
      if (open !== sidebarShown()) sidebarShown.set(open);
      if (open) chosenWidth.set(Math.min(Math.max(width, min), token("sidebar-max")));
    },
    end: saveSidebar,
  };
}

/** Whether the main pane floats as an island on the window's base (the sidebar's material), inset from its edges: everywhere but phones and terminals. */
export const island = !phone && platform.idiom !== "terminal";

/** The machine whose folders the picker shows, while it is open. */
export const picking = signal<Host>();
/** The pairing dialog open: this machine's code, or connecting to another. */
export const pairingDialog = signal<"code" | "connect">();
