// What the sidebar lists and where new sessions go: each machine's workspaces
// and their sessions, a session's state, and the new-session draft's target.
// The sidebar, the main pane, the command palette and the menu bar act through
// these, so a new session starts the same way from each of them.
import { computed, signal } from "nsh";
import { type Host, scratchPath, type SessionInfo } from "../host";
import { hosts, local, machines } from "../sync/machines";
import { browseLocal, canBrowseLocal } from "../app/folder-picker";
import { closeDrawer, isUnread, picking, placeKey, search, shown, shownSession } from "../app/nav";
import { settingsOpen } from "../settings/preferences";

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export type SessionState = "approval" | "working" | "failed" | "unread" | "idle";
/** What a session is doing, most urgent first: waiting on an approval, working, failed, finished unseen. */
export function stateOf(host: Host, session: SessionInfo): SessionState {
  if (session.waiting) return "approval";
  if (session.status === "submitted" || session.status === "streaming") return "working";
  if (session.status === "error") return "failed";
  if (isUnread(host, session.id)) return "unread";
  return "idle";
}
export const stateLabels: Record<SessionState, string> = { approval: "Needs approval", working: "Working", failed: "Failed", unread: "Finished", idle: "" };
/** The states by urgency: what a folded workspace shows of its sessions. */
export const urgency: readonly SessionState[] = ["approval", "working", "failed", "unread"];

/** Where a new session goes: a machine's workspace, or its scratch folder (no workspace). */
export type Target = { host: Host; path: string; scratch?: boolean };
export const isScratch = (host: Host, path: string) => path === scratchPath(host.home);
/** The target of a session's own workspace. */
export const targetOf = (host: Host, session: SessionInfo): Target => ({ host, path: session.workspace, scratch: isScratch(host, session.workspace) });
export const targetName = (target: Target) => (target.scratch ? "No workspace" : folderName(target.path));

/** Every machine's workspaces, and its no-workspace folder: where a draft can go. */
export const targets = (): Target[] => hosts().flatMap((host) => [...host.workspaces().map((path) => ({ host, path })), { host, path: scratchPath(host.home), scratch: true }]);

/** The workspace worked in last, on any machine: its latest session's, else the first one listed. */
export function recentWorkspace(): Target | undefined {
  const latest = hosts()
    .flatMap((host) => host.sessions().filter((session) => host.workspaces().includes(session.workspace) || isScratch(host, session.workspace)).map((session) => ({ host, session })))
    .sort((a, b) => (b.session.updated ?? 0) - (a.session.updated ?? 0))[0];
  if (latest) return targetOf(latest.host, latest.session);
  const host = hosts().find((each) => each.workspaces().length);
  return host && { host, path: host.workspaces()[0] };
}

/** Where the new-session draft sends, when chosen; else the workspace worked in last. */
const chosenTarget = signal<Target>();
/** One object per machine and path, so the draft is kept while its target stays the same. */
const targetCache = new Map<string, Target>();
export const draftTarget = computed(() => {
  const chosen = chosenTarget();
  const live = chosen && chosen.host.connected?.() !== false && (chosen.scratch || chosen.host.workspaces().includes(chosen.path));
  const target = live ? chosen : recentWorkspace();
  if (!target) return undefined;
  const key = placeKey(target.host, target.path);
  const cached = targetCache.get(key);
  if (cached?.host === target.host) return cached;
  targetCache.set(key, target);
  return target;
});
export const chooseTarget = (target: Target) => chosenTarget.set(target);
/** Whether the draft shown now (nothing else open) sends to `host`'s `path`. */
export const drafting = (host: Host, path: string) => !shown() && !settingsOpen() && draftTarget()?.host === host && draftTarget()?.path === path;

/**
 * A new session in `target`, as T3 Code starts a thread: the draft (the main pane, a phone's first page, with nothing
 * open), which makes the session when its first prompt is sent.
 */
export function startIn(target: Target) {
  chooseTarget(target);
  settingsOpen.set(false);
  shown.set(undefined);
  closeDrawer();
}

/** A new session where the one shown is, else in the workspace worked in last; with none yet, asks for one. */
export function newSession() {
  const here = shownSession();
  const target = here ? targetOf(here.host, here.session) : draftTarget();
  if (target) return startIn(target);
  addWorkspace();
}

/** The machine a new workspace or scratch session goes on: this one, else the first connected. */
const firstHost = () => hosts()[0];
/**
 * Adds a workspace on `host`: this desktop's folders in the system's dialog (NSOpenPanel, IFileDialog, the XDG
 * portal), another machine's (or a terminal's) in the folder picker's tree, which also stands in when the dialog fails.
 */
export function addWorkspaceOn(host: Host) {
  if (host !== local || !canBrowseLocal()) return picking.set(host);
  browseLocal(host.home).catch(() => picking.set(host));
}
export const addWorkspace = () => {
  const host = firstHost();
  if (host) addWorkspaceOn(host);
};
export function startScratch() {
  const host = firstHost();
  if (host) return startIn({ host, path: scratchPath(host.home), scratch: true });
}

/**
 * Whether the sidebar names machines: only once there is more than one (this one and a paired one, or two paired). With
 * one machine its heading is noise: workspaces and their sessions start at the top.
 */
export const severalMachines = () => (local ? 1 : 0) + machines().length > 1;

/** Whether `session`'s title has what the sidebar's search field holds. */
export const matches = (session: SessionInfo) => !search().trim() || session.title.toLowerCase().includes(search().trim().toLowerCase());
/** A workspace's sessions the search lets through, latest first. */
export const sessionsIn = (host: Host, path: string) =>
  host
    .sessions()
    .filter((session) => session.workspace === path && matches(session))
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
