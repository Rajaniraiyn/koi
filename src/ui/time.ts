// Every label that shows a time (an age, a time of day, a running count) is a pure function of a moment and the time
// now, and each knows when its text next changes. A label read in a binding registers that moment with one scheduler,
// which keeps a single timeout for the earliest of them all: it wakes exactly the labels whose text changes then, and
// arms for the next. No label shown, no timer. A label in a hidden subtree (`TimesShown`) or in an app in the background
// waits, and reads the time afresh when it shows again.
import { batch, cleanup, context, effect, lifecycle, locale, signal, untracked, wakeCount } from "nsh";
import { nextMidnight, nextNewYear } from "../lib/calendar";
import { display } from "../theme/preferences";

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;

// ---------------------------------------------------------------------------------------------------------------------
// Formatters: made once per locale and shape, since each costs an ICU setup.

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
type Unit = "second" | "minute" | "hour" | "day" | "week";
/** An amount of a unit as the language writes it narrowly: "5m", "3h" in English. */
const narrow = kept((tag, unit: Unit) => new Intl.NumberFormat(tag, { style: "unit", unit, unitDisplay: "narrow" }));
/** Relative words: "now" (narrow), "3 minutes ago" (long). */
const relative = kept((tag, style: "narrow" | "long") => new Intl.RelativeTimeFormat(tag, { numeric: "auto", style }));
/** Two amounts side by side as the language joins units: "3m 5s". */
const pair = kept((tag, _: "unit") => new Intl.ListFormat(tag, { type: "unit", style: "narrow" }));

// ---------------------------------------------------------------------------------------------------------------------
// Local calendar: midnights and new years, read through `Date` so a DST day is as long as it is.

const sameYear = (a: number, b: number) => new Date(a).getFullYear() === new Date(b).getFullYear();
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
/** The day ("Mar 4"), with its year when it is not `at`'s. */
const dayAt = (time: number, at: number, tag: string) => dates(tag, sameYear(time, at) ? "day" : "year").format(time);
/** A day label changes only when the year it is read in moves away from its own: at the next new year, if then. */
const nextDay = (time: number, at: number) => (sameYear(time, at) ? nextNewYear(at) : Infinity);

// ---------------------------------------------------------------------------------------------------------------------
// The styles, each a text at `at` and the moment after `at` that text next changes.

type Step = { unit: Unit; size: number };
type Ladder = readonly [Step, ...Step[]];
/** The units an age counts in; past four weeks an age is a date. */
const units: Ladder = [
  { unit: "minute", size: minute },
  { unit: "hour", size: hour },
  { unit: "day", size: day },
  { unit: "week", size: 7 * day },
];
/** Said in words, an age counts its seconds too. */
const longUnits: Ladder = [{ unit: "second", size: second }, ...units];
const dateAfter = 28 * day;
/** The largest unit of `ladder` that `age` holds once, else its smallest. */
const unitOf = (ladder: Ladder, age: number) => ladder.findLast((each) => age >= each.size) ?? ladder[0];

/** An age: "now", "5m", "3h", "2d", "2w", as the language writes them; a short date from four weeks on. */
export function ageAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  const age = at - time;
  if (age < minute) return relative(tag, "narrow").format(0, "second");
  if (age >= dateAfter) return dayAt(time, at, tag);
  const { unit, size } = unitOf(units, age);
  return narrow(tag, unit).format(Math.floor(age / size));
}

/** When `ageAt(time, ·)` next changes after `at`: the next whole unit of its age, the date at four weeks. */
export function nextAge(time: number, at: number) {
  if (!time) return Infinity;
  const age = at - time;
  if (age < minute) return time + minute;
  if (age >= dateAfter) return nextDay(time, at);
  const { size } = unitOf(units, age);
  return Math.min(time + (Math.floor(age / size) + 1) * size, time + dateAfter);
}

/** "12 seconds ago", "3 minutes ago", "yesterday", as the language says them; past a week it counts weeks. */
export function longAgeAt(time: number, at: number, tag = locale()) {
  const age = Math.max(0, at - time);
  const { unit, size } = unitOf(longUnits, age);
  return relative(tag, "long").format(-Math.floor(age / size), unit);
}

/** When `longAgeAt(time, ·)` next changes after `at`. */
export function nextLongAge(time: number, at: number) {
  const age = Math.max(0, at - time);
  const { size } = unitOf(longUnits, age);
  return time + (Math.floor(age / size) + 1) * size;
}

/** Today's time ("3:12 PM"), else the day ("Mar 4", with its year when not this one). */
export function clockAt(time: number, at: number, tag = locale()) {
  if (!time) return "";
  return sameDay(time, at) ? dates(tag, "clock").format(time) : dayAt(time, at, tag);
}

/** When `clockAt(time, ·)` next changes after `at`: the next local midnight while it is today's time. */
export function nextClock(time: number, at: number) {
  if (!time) return Infinity;
  if (sameDay(time, at)) return nextMidnight(at);
  return at < time ? nextMidnight(at) : nextDay(time, at);
}

/** A span of time: "12s", "3m 5s", "1h 4m", as the language writes and joins units. */
export function duration(ms: number, tag = locale()) {
  const seconds = Math.max(0, Math.floor(ms / second));
  if (seconds < 60) return narrow(tag, "second").format(seconds);
  // Under an hour, minutes and seconds; then hours and minutes.
  const [big, small, count] = seconds < 3600 ? (["minute", "second", seconds] as const) : (["hour", "minute", Math.floor(seconds / 60)] as const);
  return pair(tag, "unit").format([narrow(tag, big).format(Math.floor(count / 60)), narrow(tag, small).format(count % 60)]);
}

/** When the span from `start` to now, as `duration`, next changes after `at`: each second, each minute past an hour. */
export function nextDuration(start: number, at: number) {
  const span = Math.max(0, at - start);
  const step = span < hour ? second : minute;
  return start + (Math.floor(span / step) + 1) * step;
}

/** The day, the date and the time in full, for a tooltip: not live. */
export const fullTime = (time: number, tag = locale()) => dates(tag, "full").format(time);

// ---------------------------------------------------------------------------------------------------------------------
// The scheduler: a min-heap of the moments live labels change at, and one timeout for its top.

type Reader = { due: number; index: number; wake: () => void };
const heap: Reader[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let armedAt = Infinity;
let syncing = false;

const swap = (a: number, b: number) => {
  [heap[a], heap[b]] = [heap[b], heap[a]];
  heap[a].index = a;
  heap[b].index = b;
};
function up(at: number) {
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (heap[parent].due <= heap[at].due) return;
    swap(at, parent);
    at = parent;
  }
}
function down(at: number) {
  for (;;) {
    const left = 2 * at + 1;
    const right = left + 1;
    let least = at;
    if (left < heap.length && heap[left].due < heap[least].due) least = left;
    if (right < heap.length && heap[right].due < heap[least].due) least = right;
    if (least === at) return;
    swap(at, least);
    at = least;
  }
}
function insert(reader: Reader) {
  reader.index = heap.length;
  heap.push(reader);
  up(reader.index);
}
function remove(reader: Reader) {
  const at = reader.index;
  if (at < 0) return;
  reader.index = -1;
  const last = heap.pop();
  if (!last || at === heap.length) return;
  heap[at] = last;
  last.index = at;
  up(at);
  down(last.index);
}

/** The app is out of sight: no label is seen, so none is woken (they stay registered, and wake when it shows). */
let away = false;

/** Arms the one timeout for the earliest moment, after the changes of this turn settle (many labels re-register at once). */
function schedule() {
  if (syncing) return;
  syncing = true;
  queueMicrotask(sync);
}
function sync() {
  syncing = false;
  const due = away || !heap.length ? Infinity : heap[0].due;
  if (due === armedAt) return;
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  armedAt = due;
  // A timeout's delay holds 2^31 - 1 ms; a later moment is reached in steps.
  if (due !== Infinity) timer = setTimeout(fire, Math.min(Math.max(0, due - Date.now()), 2 ** 31 - 1));
}
function fire() {
  timer = undefined;
  armedAt = Infinity;
  const at = Date.now();
  const due: Reader[] = [];
  while (heap.length && heap[0].due <= at) {
    const reader = heap[0];
    remove(reader);
    due.push(reader);
  }
  batch(() => due.forEach((reader) => reader.wake()));
  schedule();
}
/** Wakes every label: they read the time afresh and register their next moments. */
function wakeAll() {
  const all = heap.splice(0);
  for (const reader of all) reader.index = -1;
  batch(() => all.forEach((reader) => reader.wake()));
  schedule();
}

// Out of sight (`background`: hidden, minimized, another app in front on a phone), nothing ticks; the labels catch up
// at once when the app shows again. An app visible without the focus (`inactive`) still shows its labels, so they stay
// true. After a sleep the timeout did not live through, every label reads the time again.
let woken = untracked(wakeCount);
effect(() => {
  const gone = lifecycle() === "background";
  const wakes = wakeCount();
  const back = (away && !gone) || (wakes !== woken && !gone);
  away = gone;
  woken = wakes;
  untracked(() => (back ? wakeAll() : schedule()));
});

/** Whether the labels under it are seen: a subtree laid out but hidden (a sidebar slid shut) gives `false`. */
export const TimesShown = context<() => boolean>(() => true);

/**
 * The time now, read in a binding whose text changes next at `next(now)`: the binding runs again then (not before, and
 * not while it is hidden or the app is away), and its registration ends with it. Read it only in a binding: elsewhere
 * nothing ends the registration (nsh drops a `cleanup` with no owner), so it would wake nothing once, at `next(now)`.
 */
export function now(next: (at: number) => number): number {
  const at = Date.now();
  if (!TimesShown()()) return at;
  const due = next(at);
  if (!(due > at) || due === Infinity) return at;
  const ring = signal(false);
  ring();
  const reader: Reader = { due, index: -1, wake: () => ring.set(true) };
  insert(reader);
  schedule();
  cleanup(() => {
    if (reader.index < 0) return;
    remove(reader);
    schedule();
  });
  return at;
}

/** What the scheduler holds now: the labels waiting and the moment its one timeout is armed for (none: `undefined`). */
export function timeline() {
  return { readers: heap.length, armedAt: timer === undefined ? undefined : armedAt };
}

// ---------------------------------------------------------------------------------------------------------------------
// Live labels, for bindings.

/** An age ("5m"), live. */
export const age = (time: number) => ageAt(time, now((at) => nextAge(time, at)));
/** "3 minutes ago", live. */
export const longAge = (time: number) => longAgeAt(time, now((at) => nextLongAge(time, at)));
/** Today's time or the day, live. */
export const clockTime = (time: number) => clockAt(time, now((at) => nextClock(time, at)));
/** The time now, for a span from `start` that is still running: it wakes at the span's next change (`nextDuration`). */
export const runningSince = (start: number) => now((at) => nextDuration(start, at));

/** Whether Settings → Times shows any time at all: what a row asks to give its age room, reading no clock of its own. */
export const showsTimes = () => display().times !== "off";

/** A moment per Settings → Times: its age, its time of day (or day), or nothing at all, which reads no clock. */
export function ago(time: number) {
  const times = display().times;
  return times === "off" ? "" : times === "absolute" ? clockTime(time) : age(time);
}
