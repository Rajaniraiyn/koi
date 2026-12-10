// JSON state kept in nsh's `Storage`: `persisted` signals, `persistedRecord`s of entries, and `remembered`
// stale-while-revalidate answers. Storage is one JSON file of at most 5 MB, rewritten whole after each change: it is for
// small preferences and small per-device state only (docs/state.md says what goes where).
import { batch, effect, lifecycle, type Signal, signal, Storage, untracked } from "nsh";
import { Application } from "nsh/desktop";
import { z } from "zod";
import { handheld } from "./traits";

const read = async <T>(key: string, schema: z.ZodType<T>): Promise<T | undefined> => {
  const saved = await Storage.getItem(key).catch(() => null);
  if (saved === null) return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(saved));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};
// A refused write (Storage past its 5 MB) leaves the value in memory for this run; it is said, not thrown.
const write = (key: string, value: unknown) => Storage.setItem(key, JSON.stringify(value)).catch((error: unknown) => console.warn(`Could not keep ${key}:`, error));

/** Calls `flush` as the app leaves the foreground (a phone backgrounding it, a switch to another window) and as a
 * desktop app quits, so writes that wait on a timer are not lost. */
export function beforeLeaving(flush: () => Promise<void> | undefined) {
  effect(() => {
    if (lifecycle() !== "active") void flush();
  });
  // Quitting a desktop app from its focused window (Ctrl+Q, Command-Q, the tray) leaves `lifecycle()` active: nsh
  // awaits a quit listener's promise (up to 200 ms), long enough for a write.
  if (!handheld) Application.on("quit", () => flush());
}

export type Persisted<T> = Signal<T> & {
  /** Resolves once the kept value (if any) is in. */
  loaded: Promise<void>;
};

/** A signal kept in Storage under `key`: `initial` until the kept value loads, then that; every write is kept. */
export function persisted<T>(key: string, initial: T, schema: z.ZodType<T>): Persisted<T> {
  const value = signal(initial);
  let touched = false;
  const loaded = read(key, schema).then((kept) => {
    // A write before the kept value came wins over it.
    if (kept !== undefined && !touched) value.set(kept);
  });
  const set = (next: T) => {
    touched = true;
    value.set(next);
    write(key, next);
  };
  return Object.assign(() => value(), { set, update: (fn: (was: T) => T) => set(fn(value())), loaded });
}

/**
 * A record kept in Storage under `key` (a JSON object of `value`s) with one signal per entry, so reading an entry wakes
 * only what reads it. Writes reach Storage `delay` ms after the last one, at once on `flush()` and whenever the app
 * leaves the foreground; setting an entry to `undefined` removes it. A write before the kept record loads wins over
 * the kept entry of the same name; the others load alongside it. An entry `keeps` says no to (one too large for
 * Storage) lasts this run only.
 */
export function persistedRecord<V>(key: string, value: z.ZodType<V>, delay: number, { keeps = () => true }: { keeps?: (value: V) => boolean } = {}) {
  const entries = new Map<string, Signal<V | undefined>>();
  const entry = (name: string) => {
    const known = entries.get(name);
    if (known) return known;
    const made = signal<V | undefined>(undefined);
    entries.set(name, made);
    return made;
  };
  const touched = new Set<string>();
  /** The names holding a value, what `keys()` lists: it changes only as an entry comes or goes, so a keystroke in one
   * entry wakes no list. Only writes change it, so a read never writes a signal. */
  const held = signal<readonly string[]>([]);
  const hold = (name: string, holds: boolean) => {
    if (untracked(held).includes(name) !== holds) held.update((all) => (holds ? [...all, name] : all.filter((each) => each !== name)));
  };
  const loaded = read(key, z.record(z.string(), value)).then((kept) => batch(() => {
    for (const [name, each] of Object.entries(kept ?? {})) if (!touched.has(name)) (entry(name).set(each), hold(name, true));
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    // Never over a record still on its way in.
    saving = loaded.then(() => {
      const kept = [...entries].flatMap(([name, each]) => {
        const now = untracked(each);
        return now === undefined || !keeps(now) ? [] : [[name, now]];
      });
      return write(key, Object.fromEntries(kept));
    });
    return saving;
  };
  const flush = () => (timer === undefined ? saving : save());
  beforeLeaving(flush);
  const set = (name: string, next: V | undefined) => {
    touched.add(name);
    batch(() => (entry(name).set(next), hold(name, next !== undefined)));
    // After the last write of a burst (typing), as said: Storage is rewritten whole, so not every `delay` during it.
    clearTimeout(timer);
    timer = setTimeout(save, delay);
  };
  return {
    get: (name: string) => entry(name)(),
    set,
    /** Removes every entry whose name `match` takes (all a forgotten machine's), once the kept ones are in. */
    forget: (match: (name: string) => boolean) => loaded.then(() => {
      for (const name of untracked(held)) if (match(name)) set(name, undefined);
    }),
    /** The names that hold a value now; reading it tracks their coming and going, not their values. */
    keys: () => held(),
    flush,
    loaded,
  };
}

/**
 * Stale-while-revalidate for one slow answer kept under `key`: `get()` gives this launch's answer once it came, else the
 * last launch's (if kept), else waits for this launch's; `get(true)` always waits for a fresh one. `ask` runs once per
 * launch (again after it failed, or on `refresh`).
 */
export function remembered<T>(key: string, schema: z.ZodType<T>, ask: () => Promise<T>) {
  let asked: { answer: Promise<T>; answered: boolean } | undefined;
  let latest: T | undefined;
  const start = () => {
    const current = { answer: ask(), answered: false };
    asked = current;
    current.answer.then(
      (answer) => {
        if (asked !== current) return;
        current.answered = true;
        latest = answer;
        return write(key, answer);
      },
      () => asked === current && (asked = undefined),
    );
    return current;
  };
  return {
    get(fresh = false): Promise<T> {
      const current = asked ?? start();
      if (fresh || current.answered) return current.answer;
      return read(key, schema).then((kept) => {
        if (latest === undefined) latest = kept;
        return kept ?? current.answer;
      });
    },
    refresh: () => start().answer,
    /** The last accepted answer, or a persisted fallback while discovery is pending or unavailable. */
    latest: () => latest,
  };
}
