import { Clipboard, type ViewRef } from "nsh";
import type { Host, SessionInfo } from "../host";
import { messageOf } from "../lib/errors";
import type { MachineEntry } from "../sync/machine";
import { forgetMachine } from "../app/machines";
import { closeSession, openSession } from "../app/nav";
import { forgetDraft, forgetSession } from "../panels";
import { discardDraft, discardDraftsIn, forgetDraftsOf, isLarge, type NewDraft } from "../composer/drafts";
import { forgetTerminalPanelsOf } from "../panels/terminal";
import { forgetHost } from "../host/storage";
import { shareSession } from "../app/share";
import { confirm } from "../ui/dialog";
import type { MenuAction } from "../ui/menu";
import { notify } from "../ui/toast";
import { nameOf } from "../lib/path";
import { openDraft, startIn, targetOf } from "./model";
import * as icon from "../ui/icon";

export const copyPath = (path: string) => void Clipboard.writeText(path).then(() => notify("Path copied"));

export async function deleteSession(host: Host, session: SessionInfo) {
  if (!(await confirm(`Delete “${session.title}”?`, "Delete", "Its conversation is deleted from the machine."))) return;
  closeSession(host, session.id);
  forgetSession(host, session.id, session.workspace);
  await host.removeSession(session.id);
  // Its unsent prompt goes with it.
  discardDraft(host, session.id);
}

/** Archives a session: it leaves the list for the Archived view, keeping everything (`Actions.archiveSession`). */
export async function archiveSession(host: Host, session: SessionInfo) {
  closeSession(host, session.id);
  try {
    await host.archiveSession(session.id);
    notify(`Archived “${session.title}”`);
  } catch (error) {
    notify(messageOf(error), { tone: "error" });
  }
}

/** Brings an archived session back and opens it. */
export async function unarchiveSession(host: Host, session: SessionInfo) {
  try {
    await host.unarchiveSession(session.id);
    openSession(host, session.id);
  } catch (error) {
    notify(messageOf(error), { tone: "error" });
  }
}

/** `anchor` is where the menu opened, so a share popover points there. */
export const share = (host: Host, session: SessionInfo, anchor?: ViewRef) => shareSession(host, session, anchor).catch((error) => notify(messageOf(error), { tone: "error" }));

export const sessionActions = [
  { id: "new", label: "New session in this workspace", icon: icon.newChat },
  { id: "copy", label: "Copy workspace path", icon: icon.copy },
  { id: "share", label: "Share transcript", icon: icon.share },
  { id: "archive", label: "Archive session", icon: icon.archive, separated: true },
  { id: "delete", label: "Delete session…", icon: icon.remove, destructive: true, separated: true },
] as const satisfies readonly MenuAction[];
type SessionActionId = (typeof sessionActions)[number]["id"];

export function runSessionAction(host: Host, session: SessionInfo, id: SessionActionId, anchor?: ViewRef) {
  if (id === "delete") return deleteSession(host, session);
  if (id === "copy") return copyPath(session.workspace);
  if (id === "share") return share(host, session, anchor);
  if (id === "archive") return archiveSession(host, session);
  return startIn(targetOf(host, session));
}

export const draftActions = [
  { id: "open", label: "Open draft", icon: icon.edit },
  { id: "discard", label: "Discard draft", icon: icon.remove, destructive: true, separated: true },
] as const satisfies readonly MenuAction[];
export type DraftActionId = (typeof draftActions)[number]["id"];

/** Throws a draft away: at once when it is short, after asking when it is long or has files (they cannot come back). */
export async function discardAsked(draft: NewDraft) {
  if (isLarge(draft) && !(await confirm("Discard this draft?", "Discard", "Its text and files are deleted from this device."))) return;
  discardDraft(draft.host, draft.key);
  forgetDraft(draft.host, draft.path, draft.id);
}

export function runDraftAction(draft: NewDraft, id: DraftActionId) {
  if (id === "open") return openDraft(draft);
  return discardAsked(draft);
}

type WorkspaceActionId = "new" | "copy" | "remove";
export const workspaceActions = (scratch?: boolean): MenuAction<WorkspaceActionId>[] => [
  { id: "new", label: "New session", icon: icon.newChat },
  { id: "copy", label: "Copy path", icon: icon.copy },
  ...(scratch ? [] : [{ id: "remove", label: "Remove workspace", icon: icon.removeFolder, destructive: true, separated: true } as const]),
];

export async function runWorkspaceAction(host: Host, path: string, id: WorkspaceActionId, scratch?: boolean) {
  if (id === "new") return startIn({ host, path, scratch });
  if (id === "copy") return copyPath(path);
  const name = nameOf(path);
  if (!(await confirm(`Remove ${name}?`, "Remove", "Its sessions stay on the machine; the folder is not touched."))) return;
  await host.removeWorkspace(path);
  // Drafts for new sessions in it have nowhere to go.
  discardDraftsIn(host, path);
}

export const machineActions = [{ id: "forget", label: "Forget this machine…", icon: icon.unlink, destructive: true }] as const satisfies readonly MenuAction[];

const forgetNotes = { this: "", koi: "Pair again with a new code from that machine.", ssh: "Add it again to use it; its sessions kept on this device stay." };

export async function askForget(machine: Pick<MachineEntry, "id" | "name" | "kind">) {
  if (!(await confirm(`Forget ${machine.name}?`, "Forget", forgetNotes[machine.kind]))) return;
  await forgetMachine(machine.id);
  // An SSH machine's sessions, which this device ran, stay with their drafts and terminals for when it is added again;
  // only the answers kept about it go. Of any other, everything this device kept of it goes (`forgetHost`).
  if (machine.kind === "ssh") return forgetHost(machine.id, { keepSessions: true });
  await Promise.all([forgetHost(machine.id), forgetDraftsOf(machine.id), forgetTerminalPanelsOf(machine.id)]);
}
