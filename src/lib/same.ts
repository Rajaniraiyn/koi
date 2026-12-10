// Shallow equality for `computed`'s `equals`: a value rebuilt from unchanged parts wakes nothing that reads it.

/** The same items in the same order. */
export const sameItems = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/** The same keys holding the same values; none on both sides counts as the same. */
export function sameEntries<T extends object>(a: T | null | undefined, b: T | null | undefined) {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  const entries = Object.entries(a);
  return entries.length === Object.keys(b).length && entries.every(([key, value]) => Object.hasOwn(b, key) && Reflect.get(b, key) === value);
}
