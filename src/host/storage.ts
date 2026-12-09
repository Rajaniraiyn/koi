// What a host keeps between launches in this device's Storage, under keys of its own: `host:<id>:<what>`. Its sessions
// and records are in the session database (`session-store.ts`), its terminals' tails in files (`terminals.ts`);
// `forgetHost` lets all of it go. docs/state.md says what lives where.
import { Storage } from "nsh";
import type { z } from "zod";
import { type Persisted, persisted, remembered } from "../lib/persisted";
import { forgetStoredHost } from "./session-store";
import { forgetKeptTerminals } from "./terminals";

/** This machine's host's id. */
export const thisHost = "this";

const prefixOf = (id: string) => `host:${id}:`;

export function hostStorage(id: string) {
  const keyOf = (what: string) => `${prefixOf(id)}${what}`;
  return {
    persisted: <T>(what: string, initial: T, schema: z.ZodType<T>): Persisted<T> => persisted(keyOf(what), initial, schema),
    remembered: <T>(what: string, schema: z.ZodType<T>, ask: () => Promise<T>) => remembered(keyOf(what), schema, ask),
  };
}
export type HostStorage = ReturnType<typeof hostStorage>;

/** Whether the Storage key `key` holds what this device keeps of host `id`: its own keys, and queries' answers about it. */
function ofHost(key: string, id: string) {
  if (key.startsWith(prefixOf(id))) return true;
  // A kept query's answer: `query:<name>:<its arguments as JSON>`, the host's id first (`lib/query.ts`).
  const query = /^query:[^:]+:(.*)$/.exec(key)?.[1];
  return query?.startsWith(JSON.stringify([id]).slice(0, -1)) ?? false;
}

/**
 * What this device keeps of a machine the user forgot goes: its Storage keys (queries' answers about it too), and its
 * sessions, records and terminals' tails. With `keepSessions` (an SSH machine, whose sessions this device ran and keeps
 * for when it is added again) only the answers kept about it go.
 */
export async function forgetHost(id: string, { keepSessions = false }: { keepSessions?: boolean } = {}) {
  const keys = await Storage.keys().catch((): string[] => []);
  const going = keys.filter((key) => (keepSessions ? key.startsWith("query:") : true) && ofHost(key, id));
  await Promise.all([
    ...going.map((key) => Storage.removeItem(key)),
    ...(keepSessions ? [] : [forgetStoredHost(id), forgetKeptTerminals(id)]),
  ]);
}
