// What can be done to a session, a workspace or a paired machine, as menu
// actions (`ui/menu.tsx`): the sidebar's context menus, the session bar's menu,
// iOS's header menu and the commands (`app/commands.ts`) all run these. A
// choice hears where its menu was opened (`anchor`: the row, the trigger), so
// a share sheet's popover points there.
import { Clipboard, type ViewRef } from "nsh";
import { Copy, FolderMinus, Share, SquarePen, Trash2, Unlink } from "nsh-icon-lucide";
import type { Host, SessionInfo } from "../host";
import { messageOf } from "../lib/errors";
import type { MachineEntry } from "../sync/machine";
import { forgetMachine } from "../sync/machines";
import { closeSession } from "../app/nav";
import { shareSession } from "../app/share";
import { confirm } from "../ui/dialog";
import type { MenuAction } from "../ui/menu";
import { notify } from "../ui/toast";
import { folderName, startIn, targetOf } from "./model";

/** Copies `path`, and says so. */
export const copyPath = (path: string) => void Clipboard.writeText(path).then(() => notify("Path copied"));

/** Deletes `session` and its conversation from its machine, once confirmed. */
export async function deleteSession(host: Host, session: SessionInfo) {
  if (!(await confirm(`Delete “${session.title}”?`, "Delete", "Its conversation is deleted from the machine."))) return;
  closeSession(host, session.id);
  await host.removeSession(session.id);
}

/** Shares `session`'s transcript from `anchor`, saying why when it cannot. */
export const share = (host: Host, session: SessionInfo, anchor?: ViewRef) => shareSession(host, session, anchor).catch((error) => notify(messageOf(error), { tone: "error" }));

/** A session's actions: its row's context menu, the session bar's menu, iOS's header menu. */
export const sessionActions = [
  { id: "new", label: "New session in this workspace", icon: SquarePen, symbol: "square.and.pencil" },
  { id: "copy", label: "Copy workspace path", icon: Copy, symbol: "doc.on.doc" },
  { id: "share", label: "Share transcript", icon: Share, symbol: "square.and.arrow.up" },
  { id: "delete", label: "Delete session…", icon: Trash2, symbol: "trash", destructive: true, separated: true },
] as const satisfies readonly MenuAction[];
type SessionActionId = (typeof sessionActions)[number]["id"];

export function runSessionAction(host: Host, session: SessionInfo, id: SessionActionId, anchor?: ViewRef) {
  if (id === "delete") return deleteSession(host, session);
  if (id === "copy") return copyPath(session.workspace);
  if (id === "share") return share(host, session, anchor);
  return startIn(targetOf(host, session));
}

/** A workspace's actions, on its heading's context menu: no removing the no-workspace folder. */
type WorkspaceActionId = "new" | "copy" | "remove";
export const workspaceActions = (scratch?: boolean): MenuAction<WorkspaceActionId>[] => [
  { id: "new", label: "New session", icon: SquarePen },
  { id: "copy", label: "Copy path", icon: Copy },
  ...(scratch ? [] : [{ id: "remove", label: "Remove workspace", icon: FolderMinus, destructive: true, separated: true } as const]),
];

export async function runWorkspaceAction(host: Host, path: string, id: WorkspaceActionId, scratch?: boolean) {
  if (id === "new") return startIn({ host, path, scratch });
  if (id === "copy") return copyPath(path);
  const name = folderName(path);
  if (await confirm(`Remove ${name}?`, "Remove", "Its sessions stay on the machine; the folder is not touched.")) await host.removeWorkspace(path);
}

/** A kept machine's action, on its heading's context menu. */
export const machineActions = [{ id: "forget", label: "Forget this machine…", icon: Unlink, destructive: true }] as const satisfies readonly MenuAction[];

/** What forgetting a machine of each kind costs, and how to get it back. */
const forgetNotes = { this: "", koi: "Pair again with a new code from that machine.", ssh: "Add it again to use it; its sessions kept on this device stay." };

/** Forgets a kept machine, once confirmed: it leaves the sidebar until it is added again. */
export async function askForget(machine: Pick<MachineEntry, "id" | "name" | "kind">) {
  if (await confirm(`Forget ${machine.name}?`, "Forget", forgetNotes[machine.kind])) forgetMachine(machine.id);
}
