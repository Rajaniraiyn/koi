// A compact age, as T3 Code's rows show it: now, 5m, 2h, 3d, 2w; from four
// weeks on, the day in the user's locale ("Mar 4", with the year when it is not
// this one). One clock for every row, ticking twice a minute. `fullTime` is
// the whole date and time, for a tooltip.
import { locale, signal } from "nsh";

const now = signal(Date.now());
setInterval(() => now.set(Date.now()), 30_000);

const minute = 60_000;
const day = 24 * 60 * minute;

/** `time`'s age from `at`: now, minutes, hours, days, weeks; a short date after four weeks. */
export function ageAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const minutes = Math.floor((at - time) / minute);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / (60 * 24))}d`;
  if (at - time < 28 * day) return `${Math.floor(minutes / (60 * 24 * 7))}w`;
  const sameYear = new Date(time).getFullYear() === new Date(at).getFullYear();
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" }).format(time);
}

/** `time`'s age now, kept current. */
export const ago = (time: number) => ageAt(time, now());

/** `time` in full, in the user's locale ("Wednesday, March 4, 2026 at 3:12 PM"), for a tooltip. */
export const fullTime = (time: number, tag = locale()) => new Intl.DateTimeFormat(tag, { dateStyle: "full", timeStyle: "short" }).format(time);
