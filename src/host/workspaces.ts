// A machine's workspaces: the folders its sessions work in, kept across launches.
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import { z } from "zod";
import type { Events } from "./events";
import type { HostStorage } from "./storage";

/** Where sessions without a workspace run: a folder of its own in the machine's home. */
export const scratchPath = (home: string) => `${home}/.koi/scratch`;

/** The folders in `path` on the machine of `sandbox`, sorted; the hidden ones (`.name`) only with `hidden`. */
export async function folders(sandbox: SandboxSession, path: string, hidden = false) {
  const entries = await sandbox.listDirectory({ path });
  if (!entries) throw new Error(`${path} doesn't exist`);
  return entries.filter((entry) => entry.type === "directory" && (hidden || !entry.name.startsWith("."))).map((entry) => entry.name).sort();
}

export function createWorkspaces(storage: HostStorage, events: Events) {
  const list = storage.persisted("workspaces", [], z.array(z.string()));
  const save = (next: string[]) => (list.set(next), events.tell({ type: "lists" }));
  return {
    list: () => list(),
    add: (path: string) => list().includes(path) || save([path, ...list()]),
    remove: (path: string) => save(list().filter((workspace) => workspace !== path)),
  };
}
