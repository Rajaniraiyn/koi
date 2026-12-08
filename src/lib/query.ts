// Keyed async cache for request/response data (live data comes through the sync layer instead). A query is declared once,
// with typed parameters; its entries are keyed by their arguments, outlive the components reading them, and refresh on
// their own: when read stale, when invalidated, when an entity they take reconnects, when the app comes back or wakes.
import { type Accessor, batch, computed, effect, lifecycle, network, type Signal, signal, untracked, wakeCount } from "nsh";
import type { z } from "zod";
import { persisted } from "./persisted";

/** Something with an identity queries are keyed by (a `Host`): `connected` false while it cannot answer. */
interface Entity {
  readonly id: string;
  connected?: Accessor<boolean>;
}
/** What a query takes: plain values, and entities (keyed by `id`, followed through `connected`). */
type Param = string | number | boolean | Entity;

/** What a fetch is given besides the arguments. */
export interface Fetching {
  /** Aborted once the fetch no longer counts: another superseded it, or nobody reads its entry any more. */
  signal: AbortSignal;
  /** Asked for by `refetch()` (a retry, Check again), not by staleness. */
  refetching: boolean;
}

interface QueryOptions<T> {
  /** How long an answer is fresh, in ms: 0 (the default) asks again for each new reader and trigger; Infinity: until invalidated. */
  stale?: number;
  /** How long an entry nobody reads is kept, in ms (5 minutes): long enough for a remount. */
  keepFor?: number;
  /** Keeps the last answer between launches, read back with this schema: shown at once until this launch's comes. */
  keep?: z.ZodType<T>;
}

/** An entry as a component reads it: the latest value (`undefined` before the first), as `resource()` gives it. */
export interface Cached<T> extends Accessor<T | undefined> {
  /** Whether a fetch runs. */
  loading(): boolean;
  /** The last fetch's error; `undefined` once one answers. The value stays. */
  error(): unknown;
  /** Fetches again now, superseding a running fetch. */
  refetch(): void;
  /** Sets the value for every reader with no fetch (an optimistic update), clearing the error. */
  mutate(value: T): T;
}

/** Any leading part of `A`: `[host, agent]`, `[host]` or `[]`. */
export type Prefix<A extends readonly unknown[]> = A extends readonly [...infer Head, unknown] ? A | Prefix<Head> : A;

/** A declared query: call it with its arguments (or an accessor of them, `undefined` reading nothing) to read its entry. */
export interface Query<A extends readonly Param[], T> {
  (args: Accessor<A | undefined>): Cached<T>;
  (...args: A): Cached<T>;
  /** The entry's value, fresh: the cached one, the running fetch's, or a new fetch's. */
  load(...args: A): Promise<T>;
  /** Reads again even if a cached value is fresh, sharing any in-flight fetch. */
  reload(...args: A): Promise<T>;
  /** Writes a value known without fetching (a pushed update): fresh, superseding a running fetch. */
  set(args: A, value: T): void;
  /** Marks the entries starting with `prefix` stale (all with none), fetching again those being read. */
  invalidate(...prefix: Prefix<A>): void;
  /** As `invalidate`, the fetches asked for (`Fetching.refetching`): a Check again over every entry it covers. */
  refetch(...prefix: Prefix<A>): void;
}

type Entry<A extends readonly Param[], T> = {
  args: A;
  parts: (string | number | boolean)[];
  value: Signal<T | undefined>;
  error: Signal<unknown>;
  loading: Signal<boolean>;
  /** When the value was last known fresh; 0: never, or invalidated since. */
  freshAt: number;
  running?: { controller: AbortController; done: Promise<T> };
  readers: number;
  /** Whether its entities answered when last read: a reader seeing them come back refetches. */
  reachable?: boolean;
  drop?: ReturnType<typeof setTimeout>;
};

const isAccessor = <A extends readonly Param[]>(input: A | readonly [Accessor<A | undefined>]): input is readonly [Accessor<A | undefined>] =>
  typeof input[0] === "function";
const partOf = (param: Param) => (typeof param === "object" ? param.id : param);
const reachable = (args: readonly Param[]) => args.every((param) => typeof param !== "object" || (param.connected?.() ?? true));
const sameArgs = (a: readonly Param[], b: readonly Param[]) => a.length === b.length && a.every((arg, index) => arg === b[index]);

const queries = new Set<{ invalidate(entity: Entity): void; revalidate(): void }>();

/** Names given by `defineQueries`, by query: a kept query's answers are stored under its name. */
const naming = new WeakMap<object, (name: string) => void>();

/** Declares a query fetching with `fetch` (given `Fetching`, then the arguments); `defineQueries` names it. */
export function query<const A extends readonly Param[], T>(
  fetch: (info: Fetching, ...args: A) => Promise<T>,
  options: QueryOptions<NoInfer<T>> = {},
): Query<A, T> {
  const { stale = 0, keepFor = 5 * 60_000, keep } = options;
  const entries = new Map<string, Entry<A, T>>();
  let name: string | undefined;
  const keptAs = (hash: string) => {
    if (name === undefined) throw new Error("A kept query is declared in defineQueries, which names it");
    return `query:${name}:${hash}`;
  };

  const isStale = (entry: Entry<A, T>) => !entry.freshAt || untracked(entry.error) !== undefined || Date.now() - entry.freshAt >= stale;
  const forget = (entry: Entry<A, T>) => {
    entry.running?.controller.abort();
    entries.delete(JSON.stringify(entry.parts));
  };
  const unread = (entry: Entry<A, T>) => (entry.drop = setTimeout(() => forget(entry), keepFor));
  const release = (entry: Entry<A, T>) => --entry.readers || unread(entry);

  function entryOf(args: A): Entry<A, T> {
    const parts = args.map(partOf);
    const hash = JSON.stringify(parts);
    const known = entries.get(hash);
    if (known) {
      if (!sameArgs(known.args, args)) {
        // Keep the last value while switching to the current host instance.
        known.args = args;
        known.freshAt = 0;
        known.reachable = untracked(() => reachable(args));
        abort(known);
      }
      return known;
    }
    const entry: Entry<A, T> = {
      args,
      parts,
      value: keep ? persisted<T | undefined>(keptAs(hash), undefined, keep.optional()) : signal<T>(),
      error: signal<unknown>(),
      loading: signal(false),
      freshAt: 0,
      readers: 0,
    };
    entries.set(hash, entry);
    unread(entry);
    return entry;
  }

  function run(entry: Entry<A, T>, refetching = false): Promise<T> {
    entry.running?.controller.abort();
    const controller = new AbortController();
    const done = new Promise<T>((resolve) => resolve(fetch({ signal: controller.signal, refetching }, ...entry.args)));
    entry.running = { controller, done };
    entry.loading.set(true);
    const settle = (fn: () => void) => {
      if (controller.signal.aborted) return;
      entry.running = undefined;
      batch(() => (fn(), entry.loading.set(false)));
    };
    done.then(
      (value) => settle(() => ((entry.freshAt = Date.now()), entry.value.set(value), entry.error.set(undefined))),
      (error: unknown) => settle(() => entry.error.set(error ?? new Error(`${name ?? "A query"} failed`))),
    );
    return done;
  }
  const abort = (entry: Entry<A, T>) => {
    entry.running?.controller.abort();
    entry.running = undefined;
    entry.loading.set(false);
  };
  /** Fetches a read, reachable entry that is stale and not already fetching. */
  const refresh = (entry: Entry<A, T>) => {
    if (entry.readers > 0 && entry.reachable !== false && !entry.running && isStale(entry)) run(entry).catch(() => {});
  };

  function hold(entry: Entry<A, T>, args: A, up: boolean) {
    clearTimeout(entry.drop);
    entry.readers++;
    if (sameArgs(entry.args, args)) {
      if (up && entry.reachable === false) entry.freshAt = 0;
      entry.reachable = up;
      refresh(entry);
    }
    return () => release(entry);
  }

  function read(args: Accessor<A | undefined>): Cached<T> {
    const current = computed<{ args: A; entry: Entry<A, T> } | undefined>((previous) => {
      const now = args();
      if (!now) return;
      if (previous && sameArgs(now, previous.args)) return previous;
      return { args: now, entry: untracked(() => entryOf(now)) };
    });
    effect(() => {
      const reading = current();
      if (!reading) return;
      // Hosts can be replaced without changing the cache key. Follow the current reader's host.
      const up = reachable(reading.args);
      return untracked(() => hold(reading.entry, reading.args, up));
    });
    const mutate = (value: T) => {
      const entry = untracked(current)?.entry;
      if (entry) batch(() => (entry.value.set(value), entry.error.set(undefined)));
      return value;
    };
    return Object.assign(() => current()?.entry.value(), {
      loading: () => current()?.entry.loading() ?? false,
      error: () => current()?.entry.error(),
      refetch() {
        const entry = untracked(current)?.entry;
        if (entry) run(entry, true).catch(() => {});
      },
      mutate,
    });
  }

  const matches = (entry: Entry<A, T>, prefix: readonly Param[]) => prefix.every((param, index) => entry.parts[index] === partOf(param));
  const invalidateWhere = (match: (entry: Entry<A, T>) => boolean, refetching = false) => {
    for (const entry of entries.values()) {
      if (!match(entry)) continue;
      entry.freshAt = 0;
      if (entry.readers > 0 && entry.reachable !== false) run(entry, refetching).catch(() => {});
    }
  };
  queries.add({
    invalidate: (entity) => invalidateWhere((entry) => entry.args.some((param) => typeof param === "object" && param.id === entity.id)),
    revalidate: () => entries.forEach(refresh),
  });

  const declared = Object.assign((...input: A | readonly [Accessor<A | undefined>]) => read(isAccessor(input) ? input[0] : () => input), {
    load(...args: A): Promise<T> {
      const entry = entryOf(args);
      const now = untracked(entry.value);
      if (entry.running) return entry.running.done;
      return now !== undefined && !isStale(entry) ? Promise.resolve(now) : run(entry);
    },
    reload(...args: A): Promise<T> {
      const entry = entryOf(args);
      return entry.running?.done ?? run(entry);
    },
    set(args: A, value: T) {
      const entry = entryOf(args);
      batch(() => {
        abort(entry);
        entry.freshAt = Date.now();
        entry.value.set(value);
        entry.error.set(undefined);
      });
    },
    invalidate: (...prefix: Prefix<A>) => invalidateWhere((entry) => matches(entry, prefix)),
    refetch: (...prefix: Prefix<A>) => invalidateWhere((entry) => matches(entry, prefix), true),
  });
  naming.set(declared, (given) => (name = given));
  return declared;
}

/**
 * Koi's queries, named by their keys (the names kept answers are stored under: renaming one forgets them). Returns
 * `queries` as given, so each keeps its declared type.
 */
export function defineQueries<Q extends Record<string, object>>(queries: Q): Q {
  for (const [name, each] of Object.entries(queries)) naming.get(each)?.(name);
  return queries;
}

/** Marks every entry taking `entity` stale (a host whose data changed under it), fetching again those being read. */
export const invalidate = (entity: Entity) => queries.forEach((each) => each.invalidate(entity));

/** Fetches every read entry that went stale or failed: the app came back, woke or got online (done on its own). */
export const revalidate = () => queries.forEach((each) => each.revalidate());

effect(() => {
  wakeCount();
  if (lifecycle() === "active" && network().online) untracked(revalidate);
});
