// What the conversation remembers for the life of the app (scroll places, open groups, thoughts' times) is kept for the
// most recently used keys only, so a long-running app that visits many sessions holds a bounded amount of it.

/** A map that keeps the `limit` keys set or read most recently, letting the oldest go. */
export function recent<K, V>(limit: number) {
  const entries = new Map<K, V>();
  const touch = (key: K, value: V) => {
    entries.delete(key);
    entries.set(key, value);
    for (const oldest of entries.keys()) {
      if (entries.size <= limit) break;
      entries.delete(oldest);
    }
    return value;
  };
  return {
    get: (key: K) => {
      const value = entries.get(key);
      return value === undefined ? undefined : touch(key, value);
    },
    set: touch,
  };
}
