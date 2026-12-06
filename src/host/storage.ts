// What a host keeps between launches, under keys of its own: `host:<id>:<what>`.
import { type Persisted, persisted, remembered } from "../lib/persisted";
import type { z } from "zod";

/** This machine's host's id. */
export const thisHost = "this";

export function hostStorage(id: string) {
  const keyOf = (what: string) => `host:${id}:${what}`;
  return {
    /** `persisted` under this host's key for `what`. */
    persisted: <T>(what: string, initial: T, schema: z.ZodType<T>): Persisted<T> => persisted(keyOf(what), initial, schema),
    /** `remembered` under this host's key for `what`. */
    remembered: <T>(what: string, schema: z.ZodType<T>, ask: () => Promise<T>) => remembered(keyOf(what), schema, ask),
  };
}
export type HostStorage = ReturnType<typeof hostStorage>;
