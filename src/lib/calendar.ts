// The local calendar's boundaries: the first instant of the next day and of the next year, in the device's zone. The
// engine's local `Date` is off across a DST change (`firstAfter`, `upstream/local-date.ts`).
import { firstAfter } from "../upstream/local-date";

/** The start of the local day after `at`'s (its midnight, or its first hour where midnight is skipped). */
export function nextMidnight(at: number) {
  const date = new Date(at);
  const today = date.toDateString();
  return firstAfter(at, new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime(), (time) => new Date(time).toDateString() !== today);
}

/** The start of the local year after `at`'s. */
export function nextNewYear(at: number) {
  const year = new Date(at).getFullYear();
  return firstAfter(at, new Date(year + 1, 0, 1).getTime(), (time) => new Date(time).getFullYear() !== year);
}
