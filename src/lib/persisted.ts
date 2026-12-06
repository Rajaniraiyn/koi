// JSON state kept in nsh's `Storage`: `persisted` signals, and `remembered` stale-while-revalidate answers.
import { type Signal, signal, Storage } from "nsh";
import type { z } from "zod";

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
const write = (key: string, value: unknown) => void Storage.setItem(key, JSON.stringify(value)).catch(() => {});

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
 * Stale-while-revalidate for one slow answer kept under `key`: `get()` gives this launch's answer once it came, else the
 * last launch's (if kept), else waits for this launch's; `get(true)` always waits for a fresh one. `ask` runs once per
 * launch (again after it failed, or on `refresh`).
 */
export function remembered<T>(key: string, schema: z.ZodType<T>, ask: () => Promise<T>) {
  let asked: { answer: Promise<T>; answered: boolean } | undefined;
  const refresh = () => {
    const current = { answer: ask(), answered: false };
    asked = current;
    current.answer.then(
      (answer) => ((current.answered = true), write(key, answer)),
      () => asked === current && (asked = undefined),
    );
    return current.answer;
  };
  return {
    get(fresh = false): Promise<T> {
      const current = asked;
      if (!current) {
        const answer = refresh();
        return fresh ? answer : read(key, schema).then((kept) => kept ?? answer);
      }
      return fresh || current.answered ? current.answer : read(key, schema).then((kept) => kept ?? current.answer);
    },
    refresh,
  };
}
