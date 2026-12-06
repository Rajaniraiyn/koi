// A compact age, as T3 Code's rows show it: now, 5m, 2h, 3d, 2w; from four
// weeks on, the day in the user's locale ("Mar 4", with the year when it is not
// this one). One clock for every row, ticking twice a minute. `fullTime` is
// the whole date and time, for a tooltip. Settings' Times can show the time
// itself instead (today's time, else the day), or none.
import { locale, signal } from "nsh";
import { display } from "../settings/preferences";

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

/** `time` as of `at`: today's time ("3:12 PM"), else its day as an age's ("Mar 4", with its year when not this one). */
export function timeAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const date = new Date(time);
  const today = new Date(at);
  if (date.toDateString() === today.toDateString()) return new Intl.DateTimeFormat(tag, { timeStyle: "short" }).format(time);
  const sameYear = date.getFullYear() === today.getFullYear();
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" }).format(time);
}

/** `time` as rows show it now, kept current: its age, its time or day, or nothing, as Settings' Times says. */
export function ago(time: number) {
  const times = display().times;
  return times === "off" ? "" : times === "absolute" ? timeAt(time, now()) : ageAt(time, now());
}

/** `time` in full, in the user's locale ("Wednesday, March 4, 2026 at 3:12 PM"), for a tooltip. */
export const fullTime = (time: number, tag = locale()) => new Intl.DateTimeFormat(tag, { dateStyle: "full", timeStyle: "short" }).format(time);
