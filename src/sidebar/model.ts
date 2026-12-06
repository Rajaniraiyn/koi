import { computed, signal } from "nsh";
import { type Host, scratchPath, type SessionInfo } from "../host";
import { hosts, local, machineList } from "../sync/machines";
import { browseLocal, canBrowseLocal } from "../app/folder-picker";
import { closeDrawer, isUnread, picking, placeKey, search, settingsOpen, shown, shownSession } from "../app/nav";

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export type SessionState = "approval" | "working" | "failed" | "unread" | "idle";
export function stateOf(host: Host, session: SessionInfo): SessionState {
  if (session.waiting) return "approval";
  if (session.status === "submitted" || session.status === "streaming") return "working";
  if (session.status === "error") return "failed";
  if (isUnread(host, session.id)) return "unread";
  return "idle";
}
export const stateLabels: Record<SessionState, string> = { approval: "Needs approval", working: "Working", failed: "Failed", unread: "Finished", idle: "" };
/** Most urgent first: what a folded workspace shows of its sessions. */
export const urgency: readonly SessionState[] = ["approval", "working", "failed", "unread"];

/** Where a new session goes: a machine's workspace, or its scratch folder (no workspace). */
export type Target = { host: Host; path: string; scratch?: boolean };
export const isScratch = (host: Host, path: string) => path === scratchPath(host.home);
export const targetOf = (host: Host, session: SessionInfo): Target => ({ host, path: session.workspace, scratch: isScratch(host, session.workspace) });
export const targetName = (target: Target) => (target.scratch ? "No workspace" : folderName(target.path));

export const targets = (): Target[] => hosts().flatMap((host) => [...host.workspaces().map((path) => ({ host, path })), { host, path: scratchPath(host.home), scratch: true }]);

function recentWorkspace(): Target | undefined {
  const latest = hosts()
    .flatMap((host) => host.sessions().filter((session) => host.workspaces().includes(session.workspace) || isScratch(host, session.workspace)).map((session) => ({ host, session })))
    .sort((a, b) => (b.session.updated ?? 0) - (a.session.updated ?? 0))[0];
  if (latest) return targetOf(latest.host, latest.session);
  const host = hosts().find((each) => each.workspaces().length);
  return host && { host, path: host.workspaces()[0] };
}

/** Chosen draft target; unset falls back to the workspace worked in last. */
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
export const drafting = (host: Host, path: string) => !shown() && !settingsOpen() && draftTarget()?.host === host && draftTarget()?.path === path;

/** Shows the draft for `target`; the session is made when its first prompt is sent. */
export function startIn(target: Target) {
  chooseTarget(target);
  settingsOpen.set(false);
  shown.set(undefined);
  closeDrawer();
}

export function newSession() {
  const here = shownSession();
  const target = here ? targetOf(here.host, here.session) : draftTarget();
  if (target) return startIn(target);
  addWorkspace();
}

const firstHost = () => hosts()[0];
/** Local folders use the system dialog; other machines (or a failed dialog) use the folder picker's tree. */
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

/** The sidebar names machines only once there is more than one. */
export const severalMachines = () => machineList().length > 1;

export const matches = (session: SessionInfo) => !search().trim() || session.title.toLowerCase().includes(search().trim().toLowerCase());
export const sessionsIn = (host: Host, path: string) =>
  host
    .sessions()
    .filter((session) => session.workspace === path && matches(session))
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
