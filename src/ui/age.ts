import { locale, signal } from "nsh";
import { display } from "../settings/preferences";

const now = signal(Date.now());
setInterval(() => now.set(Date.now()), 30_000);

const minute = 60_000;
const day = 24 * 60 * minute;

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
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" }).format(time);
}

/** Today's time ("3:12 PM"), else the day ("Mar 4", with the year when not this one). */
export function timeAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const date = new Date(time);
  const today = new Date(at);
  if (date.toDateString() === today.toDateString()) return new Intl.DateTimeFormat(tag, { timeStyle: "short" }).format(time);
  const sameYear = date.getFullYear() === today.getFullYear();
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" }).format(time);
}

/** Per Settings' Times: age, absolute time or day, or nothing. Ticks twice a minute. */
export function ago(time: number) {
  const times = display().times;
  return times === "off" ? "" : times === "absolute" ? timeAt(time, now()) : ageAt(time, now());
}

export const fullTime = (time: number, tag = locale()) => new Intl.DateTimeFormat(tag, { dateStyle: "full", timeStyle: "short" }).format(time);
