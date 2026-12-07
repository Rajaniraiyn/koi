import { locale } from "nsh";
import { display } from "../theme/preferences";
import { ticker } from "./ticker";

const minute = 60_000;
const day = 24 * 60 * minute;

// Both outputs change only on the minute, so one tick a minute, and only while a time label is showing.
const now = ticker(minute);

// A formatter costs an ICU setup: one per locale and shape.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tag: string, shape: string, options: Intl.DateTimeFormatOptions) {
  const key = `${tag}|${shape}`;
  const cached = formatters.get(key);
  if (cached) return cached;
  const made = new Intl.DateTimeFormat(tag, options);
  formatters.set(key, made);
  return made;
}
const dayOf = (tag: string, withYear: boolean) => formatter(tag, withYear ? "day-year" : "day", { month: "short", day: "numeric", year: withYear ? "numeric" : undefined });

/** Now, 5m, 2h, 3d, 2w; a short date from four weeks on. */
export function ageAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const minutes = Math.floor((at - time) / minute);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / (60 * 24))}d`;
  if (at - time < 28 * day) return `${Math.floor(minutes / (60 * 24 * 7))}w`;
  const sameYear = new Date(time).getFullYear() === new Date(at).getFullYear();
  return dayOf(tag, !sameYear).format(time);
}

/** Today's time ("3:12 PM"), else the day ("Mar 4", with the year when not this one). */
export function timeAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const date = new Date(time);
  const today = new Date(at);
  if (date.toDateString() === today.toDateString()) return formatter(tag, "clock", { timeStyle: "short" }).format(time);
  const sameYear = date.getFullYear() === today.getFullYear();
  return dayOf(tag, !sameYear).format(time);
}

/** Per Settings' Times: age, absolute time or day, or nothing. Ticks once a minute while read. */
export function ago(time: number) {
  const times = display().times;
  return times === "off" ? "" : times === "absolute" ? timeAt(time, now()) : ageAt(time, now());
}

export const fullTime = (time: number, tag = locale()) => formatter(tag, "full", { dateStyle: "full", timeStyle: "short" }).format(time);
