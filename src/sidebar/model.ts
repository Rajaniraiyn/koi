import { computed, signal, untracked } from "nsh";
import { hasDraft, makeDraftId, type NewDraft, newDraftKey, newDrafts } from "../composer/drafts";
import { nameOf } from "../lib/path";
import { busy, type Host, scratchPath, type SessionInfo } from "../host";
import { hosts, local, machineList } from "../app/machines";
import { browseLocal, canBrowseLocal } from "../app/folder-picker";
import { isUnread, picking, search, settingsOpen, shown, shownSession } from "../app/nav";
import { closeDrawer } from "../ui/sidebar-layout";
import { searchSessions } from "../app/transcript-search";


export type SessionState = "approval" | "working" | "failed" | "background" | "unread" | "idle";
export function stateOf(host: Host, session: SessionInfo): SessionState {
  if (session.waiting) return "approval";
  if (busy(session.status)) return "working";
  if (session.status === "error") return "failed";
  if (session.background) return "background";
  if (isUnread(host, session.id)) return "unread";
  return "idle";
}
export const stateLabels: Record<SessionState, string> = { approval: "Needs approval", working: "Working", failed: "Failed", background: "Working in the background", unread: "Finished", idle: "" };
/** Most urgent first: what a folded workspace shows of its sessions. */
export const urgency: readonly SessionState[] = ["approval", "working", "failed", "background", "unread"];

/** Where a new session goes: a machine's workspace, or its scratch folder (no workspace). */
export type Target = { host: Host; path: string; scratch?: boolean };
export const isScratch = (host: Host, path: string) => path === scratchPath(host.home);
export const targetOf = (host: Host, session: SessionInfo): Target => ({ host, path: session.workspace, scratch: isScratch(host, session.workspace) });
export const targetName = (target: Target) => (target.scratch ? "No workspace" : nameOf(target.path));

export const targets = (): Target[] => hosts().flatMap((host) => [...host.workspaces().map((path) => ({ host, path })), { host, path: scratchPath(host.home), scratch: true }]);

function recentWorkspace(): Target | undefined {
  let latest: { host: Host; session: SessionInfo } | undefined;
  let fallback: Target | undefined;
  for (const host of hosts()) {
    const folders = host.workspaces();
    if (!fallback && folders.length) fallback = { host, path: folders[0] };
    const available = new Set(folders).add(scratchPath(host.home));
    for (const session of host.sessions()) {
      if (available.has(session.workspace) && (!latest || (session.updated ?? 0) > (latest.session.updated ?? 0))) {
        latest = { host, session };
      }
    }
  }
  return latest ? targetOf(latest.host, latest.session) : fallback;
}

/** Chosen draft target; unset falls back to the workspace worked in last. */
const chosenTarget = signal<Target>();
/** Keep the current draft while its machine and workspace stay selected. */
export const draftTarget = computed(() => {
  const chosen = chosenTarget();
  const live = chosen && chosen.host.connected?.() !== false && (chosen.scratch || chosen.host.workspaces().includes(chosen.path));
  return live ? chosen : recentWorkspace();
}, { equals: (a, b) => a?.host === b?.host && a?.path === b?.path });
export const chooseTarget = (target: Target) => chosenTarget.set(target);

/** The new conversation shown when no session is (its draft's key is `newDraftKey(draftId())`). Several can wait,
 * each a draft row of its own in the sidebar once typed in; the one shown is replaced by a fresh one only when it has
 * nothing in it to lose. */
export const draftId = signal(makeDraftId());
export const isDraftOpen = (host: Host, id: string) => !shown() && !settingsOpen() && draftId() === id && draftTarget()?.host === host;

/** Shows the new conversation for `target` (a draft row's own `id`, else a fresh one, or the empty one shown now);
 * the session is made when its first prompt is sent. */
export function startIn(target: Target, id?: string) {
  const now = untracked(draftTarget);
  const reusable = !shown() && now?.host === target.host && now.path === target.path && !hasDraft(target.host, newDraftKey(untracked(draftId)));
  draftId.set(id ?? (reusable ? untracked(draftId) : makeDraftId()));
  chooseTarget(target);
  settingsOpen.set(false);
  shown.set(undefined);
  closeDrawer();
}

/** Brings a draft row's conversation back into the composer with its text. */
export const openDraft = (draft: NewDraft) => startIn({ host: draft.host, path: draft.path, scratch: isScratch(draft.host, draft.path) }, draft.id);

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

const needle = computed(() => search().trim().toLowerCase());
/** The sessions whose transcripts hold the words searched (each machine's store answers, once the typing rests). */
const inTranscripts = signal<ReadonlySet<string>>(new Set());
/** Starts reading what the stores find for the sidebar's search. Call once while rendering the sidebar. */
export const followTranscriptSearch = () => searchSessions(search, inTranscripts);
/** A session matches the search by its title or by its transcript. */
export const matches = (session: SessionInfo) => !needle() || session.title.toLowerCase().includes(needle()) || inTranscripts().has(session.id);
export function matchingSessionsByWorkspace(host: Host) {
  const groups = new Map<string, SessionInfo[]>();
  for (const session of host.sessions()) {
    if (!matches(session)) continue;
    const group = groups.get(session.workspace);
    if (group) group.push(session);
    else groups.set(session.workspace, [session]);
  }
  for (const group of groups.values()) group.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  return groups;
}

/** `host`'s new-conversation drafts under their workspaces (a search keeps those whose prompt matches); a draft whose
 * workspace is gone from the machine is not listed (it comes back with the workspace). */
export function draftsByWorkspace(host: Host) {
  const places = new Set(host.workspaces()).add(scratchPath(host.home));
  const groups = new Map<string, NewDraft[]>();
  for (const draft of newDrafts(host)) {
    if (!places.has(draft.path) || (needle() && !draft.text.toLowerCase().includes(needle()))) continue;
    const group = groups.get(draft.path);
    if (group) group.push(draft);
    else groups.set(draft.path, [draft]);
  }
  return groups;
}

export const sameSessions = (a: readonly SessionInfo[], b: readonly SessionInfo[]) => a.length === b.length && a.every((session, index) => session === b[index]);
