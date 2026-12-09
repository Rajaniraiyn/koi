import { locale } from "nsh";
import { display } from "../theme/preferences";
import { ticker } from "./ticker";

const minute = 60_000;
const day = 24 * 60 * minute;

// Both outputs change only on the minute, so one tick a minute, and only while a time label is showing.
const now = ticker(minute);

/** `make`'s formatter for a locale and a shape, made once: a formatter costs an ICU setup. */
function kept<Shape extends string, Formatter>(make: (tag: string, shape: Shape) => Formatter) {
  const made = new Map<string, Formatter>();
  return (tag: string, shape: Shape) => {
    const key = `${tag}|${shape}`;
    const known = made.get(key);
    if (known) return known;
    const fresh = make(tag, shape);
    made.set(key, fresh);
    return fresh;
  };
}

const dateShapes = {
  day: { month: "short", day: "numeric" },
  year: { month: "short", day: "numeric", year: "numeric" },
  clock: { timeStyle: "short" },
  full: { dateStyle: "full", timeStyle: "short" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const dates = kept((tag, shape: keyof typeof dateShapes) => new Intl.DateTimeFormat(tag, dateShapes[shape]));
/** The day ("Mar 4"), with its year when it is not `at`'s. */
const dayAt = (time: number, at: number, tag: string) => dates(tag, new Date(time).getFullYear() === new Date(at).getFullYear() ? "day" : "year").format(time);

/** The units an age counts in, each with the minutes it holds; past four weeks an age is a date. */
const units = [
  { unit: "minute", minutes: 1 },
  { unit: "hour", minutes: 60 },
  { unit: "day", minutes: 60 * 24 },
  { unit: "week", minutes: 60 * 24 * 7 },
] as const;
/** An amount of a unit as the language writes it narrowly: "5m", "3h" in English. */
const narrow = kept((tag, unit: (typeof units)[number]["unit"]) => new Intl.NumberFormat(tag, { style: "unit", unit, unitDisplay: "narrow" }));
/** The language's word for this moment: "now". */
const relative = kept((tag, style: "narrow") => new Intl.RelativeTimeFormat(tag, { numeric: "auto", style }));

/** Now, 5m, 2h, 3d, 2w, as the language writes them; a short date from four weeks on. */
export function ageAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const minutes = Math.floor((at - time) / minute);
  if (minutes < 1) return relative(tag, "narrow").format(0, "second");
  if (at - time >= 28 * day) return dayAt(time, at, tag);
  const { unit, minutes: size } = units.findLast((each) => minutes >= each.minutes) ?? units[0];
  return narrow(tag, unit).format(Math.floor(minutes / size));
}

/** Today's time ("3:12 PM"), else the day ("Mar 4", with the year when not this one). */
export function timeAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  return new Date(time).toDateString() === new Date(at).toDateString() ? dates(tag, "clock").format(time) : dayAt(time, at, tag);
}

/** Per Settings' Times: age, absolute time or day, or nothing. Ticks once a minute while read. */
export function ago(time: number) {
  const times = display().times;
  return times === "off" ? "" : times === "absolute" ? timeAt(time, now()) : ageAt(time, now());
}

export const fullTime = (time: number, tag = locale()) => dates(tag, "full").format(time);
