// What a host keeps between launches, under keys of its own: `host:<name>:<what>`.
//
// Before hosts had names in their keys, the machine's one host kept its state under bare keys (`workspaces`, `agent`,
// `workspace-defaults`, `defaults`, `health`, `models:<agent>`). `persisted` here is a one-way migration from those:
// the first launch that finds the host's own key empty reads the bare key, and keeps what it holds under the new one
// (the bare key is left alone, so an older Koi still runs). Caches (`remembered`) are not migrated: the first launch
// asks the agents again, as one with no cache does.
import { Storage } from "nsh";
import type { z } from "zod";
import { type Persisted, persisted, remembered } from "../lib/persisted";

export function hostStorage(host: string) {
  const keyOf = (what: string) => `host:${host}:${what}`;
  return {
    /** `persisted` under this host's key for `what`, starting from the bare key's value when it has none yet. `decode`: how a bare key's string reads (JSON, unless it kept plain text). */
    persisted<T>(what: string, initial: T, schema: z.ZodType<T>, decode: (saved: string) => unknown = JSON.parse): Persisted<T> {
      const key = keyOf(what);
      const value = persisted(key, initial, schema);
      value.loaded = value.loaded.then(async () => {
        if ((await Storage.getItem(key).catch(() => null)) !== null) return;
        const bare = await Storage.getItem(what).catch(() => null);
        if (bare === null) return;
        try {
          const parsed = schema.safeParse(decode(bare));
          if (parsed.success) value.set(parsed.data);
        } catch {}
      });
      return value;
    },
    /** `remembered` under this host's key for `what`. */
    remembered: <T>(what: string, schema: z.ZodType<T>, ask: () => Promise<T>) => remembered(keyOf(what), schema, ask),
  };
}
export type HostStorage = ReturnType<typeof hostStorage>;
