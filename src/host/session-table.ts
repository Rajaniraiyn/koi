// Sessions by id. A row, a tool call or a divider asks about one session of a list that can hold thousands: it reads that
// session from a table built once per list (not a `find` per reader), so what a reader costs is a lookup, and what it
// wakes is its own computed (`computed(() => sessionOf(host, id))`), which wakes its views only when its session changed.
import type { Host, SessionInfo } from ".";

const tables = new WeakMap<readonly SessionInfo[], ReadonlyMap<string, SessionInfo>>();

/** The sessions of `list` by id, built once per list. */
export function sessionTable(list: readonly SessionInfo[]) {
  const known = tables.get(list);
  if (known) return known;
  const made = new Map(list.map((session) => [session.id, session]));
  tables.set(list, made);
  return made;
}

/** The session `id` of `host`'s list (tracked: it reads the list). */
export const sessionOf = (host: Pick<Host, "sessions">, id: string): SessionInfo | undefined => sessionTable(host.sessions()).get(id);
