// What a host keeps between launches, under keys of its own: `host:<id>:<what>`.
//
// Before hosts had ids, this machine's host was keyed by its name (`host:<name>:<what>`), and before that it kept its
// state under bare keys (`workspaces`, `agent`, `workspace-defaults`, `defaults`, `health`, `models:<agent>`): both are
// this machine's alone (`thisHost`), never another machine's. `persisted` here is a one-way migration from those: the
// first launch that finds this host's own key empty reads the name's key, else the bare key, and keeps what it holds
// under the new one (the old keys are left alone, so an older Koi still runs). Caches (`remembered`) are not migrated:
// the first launch asks the agents again, as one with no cache does.
import { Storage } from "nsh";
import type { z } from "zod";
import { type Persisted, persisted, remembered } from "../lib/persisted";

/** This machine's host's id: the one whose state older launches kept under its name and under bare keys. */
export const thisHost = "this";

export function hostStorage(id: string, name: string) {
  const keyOf = (host: string, what: string) => `host:${host}:${what}`;
  /** What `key` holds as `schema` reads it, if anything. */
  const readOld = async <T>(key: string, schema: z.ZodType<T>, decode: (saved: string) => unknown) => {
    const saved = await Storage.getItem(key).catch(() => null);
    if (saved === null) return undefined;
    try {
      const parsed = schema.safeParse(decode(saved));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    /**
     * `persisted` under this host's key for `what`; this machine's starts from its name's key, else the bare key, when
     * it has none yet. `decode`: how a bare key's string reads (JSON, unless it kept plain text).
     */
    persisted<T>(what: string, initial: T, schema: z.ZodType<T>, decode: (saved: string) => unknown = JSON.parse): Persisted<T> {
      const key = keyOf(id, what);
      const value = persisted(key, initial, schema);
      value.loaded = value.loaded.then(async () => {
        if (id !== thisHost || (await Storage.getItem(key).catch(() => null)) !== null) return;
        const old = (await readOld(keyOf(name, what), schema, JSON.parse)) ?? (await readOld(what, schema, decode));
        if (old !== undefined) value.set(old);
      });
      return value;
    },
    /** `remembered` under this host's key for `what`. */
    remembered: <T>(what: string, schema: z.ZodType<T>, ask: () => Promise<T>) => remembered(keyOf(id, what), schema, ask),
  };
}
export type HostStorage = ReturnType<typeof hostStorage>;
