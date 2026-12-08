// Which machines this host's agents may delegate to, and how much the delegated work may do there. Off until the user
// enables it, per paired machine, here on the device that runs the delegating agent: a paired token alone grants nothing.
import { z } from "zod";
import { type Access, accessSchema } from "../../harness/access";
import type { HostStorage } from "../storage";

export function createPolicy(storage: HostStorage) {
  const kept = storage.persisted("delegation", {}, z.record(z.string(), accessSchema));
  /** Whether this machine makes isolated checkouts by cloning files (`worktree/`): off unless the user turns it on. */
  const clones = storage.persisted("worktree-clones", false, z.boolean());
  /** "Remove clean checkouts automatically" (dirty ones always ask). Default on. */
  const autoRemove = storage.persisted("worktree-auto-remove", true, z.boolean());
  return {
    cloneCheckouts: (): boolean => clones(),
    setCloneCheckouts: (on: boolean) => clones.set(on),
    autoRemoveClean: (): boolean => autoRemove(),
    setAutoRemoveClean: (on: boolean) => autoRemove.set(on),
    /** The cap per machine id (`Host.id`); a machine with no entry is off. */
    policy: (): Record<string, Access> => kept(),
    /** The cap for `machine`: none when delegation to it is off. */
    access: (machine: string): Access | undefined => kept()[machine],
    /** Enables delegation to `machine` up to `access`, or turns it off with none. */
    setAccess(machine: string, access?: Access) {
      const { [machine]: _, ...rest } = kept();
      kept.set(access ? { ...rest, [machine]: access } : rest);
    },
    loaded: Promise.all([kept.loaded, clones.loaded, autoRemove.loaded]).then(() => {}),
  };
}
export type Policy = ReturnType<typeof createPolicy>;
