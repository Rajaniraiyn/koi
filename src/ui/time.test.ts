import { effect, signal } from "nsh";
import { expect, open, test } from "nsh/test";
import { ageAt, clockAt, duration, fullTime, longAgeAt, nextAge, nextClock, nextDuration, nextLongAge, now, timeline } from "./time";

const at = Date.UTC(2026, 11, 6, 12);
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;

/** Every moment a label shows from `from` to `to`, walked by its own `next`: the text must change at each, and only there. */
function walk(text: (at: number) => string, next: (at: number) => number, from: number, to: number) {
  const changes: number[] = [];
  for (let t = from; t < to; ) {
    const due = next(t);
    expect(due).toBeGreaterThan(t);
    if (due >= to) break;
    // Just before its moment the text is still the one it was; at it, another.
    expect(text(due - 1)).toBe(text(t));
    expect(text(due)).not.toBe(text(due - 1));
    changes.push(due);
    t = due;
  }
  return changes;
}

test("an age is compact up to four weeks, then the day, with its year when not this one", () => {
  expect(ageAt(0, at, "en-US")).toBe("");
  expect(ageAt(at - 20_000, at, "en-US")).toBe("now");
  expect(ageAt(at - 5 * minute, at, "en-US")).toBe("5m");
  expect(ageAt(at - 3 * hour, at, "en-US")).toBe("3h");
  expect(ageAt(at - 2 * day, at, "en-US")).toBe("2d");
  expect(ageAt(at - 27 * day, at, "en-US")).toBe("3w");
  expect(ageAt(Date.UTC(2026, 2, 4, 12), at, "en-US")).toBe("Mar 4");
  expect(ageAt(Date.UTC(2025, 2, 4, 12), at, "en-US")).toBe("Mar 4, 2025");
});

test("an age changes at its whole units from the moment, not from the clock's minute", () => {
  const time = at - 4 * minute - 59 * second;
  expect(ageAt(time, at, "en-US")).toBe("4m");
  // One second later, not up to a minute later.
  expect(nextAge(time, at)).toBe(at + second);
  expect(ageAt(time, at + second, "en-US")).toBe("5m");
  expect(nextAge(at, at)).toBe(at + minute);
  expect(nextAge(at - 59 * minute, at)).toBe(at + minute);
  expect(nextAge(at - 23 * hour - 30 * minute, at)).toBe(at + 30 * minute);
  expect(nextAge(at - 27 * day, at)).toBe(at + day);
  expect(nextAge(0, at)).toBe(Infinity);
});

test("an age's moments are exactly where its text changes, from now through weeks to the date", () => {
  const time = at - 30 * second;
  const changes = walk((t) => ageAt(time, t, "en-US"), (t) => nextAge(time, t), at, time + 30 * day);
  // now → 1m … 59m, 1h … 23h, 1d … 6d, 1w … 3w, the date: 59 + 23 + 6 + 3 + 1 changes and the first.
  expect(changes.length).toBe(1 + 59 + 23 + 6 + 3);
  expect(changes.at(-1)).toBe(time + 28 * day);
});

test("a day label changes only when the year turns", () => {
  const march = new Date(2026, 2, 4, 12).getTime();
  const now = new Date(2026, 11, 6, 12).getTime();
  expect(nextAge(march, now)).toBe(new Date(2027, 0, 1).getTime());
  expect(ageAt(march, new Date(2027, 0, 1).getTime(), "en-US")).toBe("Mar 4, 2026");
  expect(nextAge(new Date(2025, 2, 4).getTime(), now)).toBe(Infinity);
});

test("the full time names the day, the date and the time (in the device's time zone)", () => {
  expect(fullTime(new Date(2026, 2, 4, 15, 12).getTime(), "en-US")).toMatch(/^Wednesday, March 4, 2026.*3:12/);
});

test("a time shows as today's time, else its day", () => {
  expect(clockAt(0, at, "en-US")).toBe("");
  const noon = new Date(2026, 11, 6, 12).getTime();
  expect(clockAt(noon - 5 * minute, noon, "en-US")).toMatch(/^11:55/);
  expect(clockAt(Date.UTC(2026, 2, 4, 12), at, "en-US")).toBe("Mar 4");
  expect(clockAt(Date.UTC(2025, 2, 4, 12), at, "en-US")).toBe("Mar 4, 2025");
});

test("a time of day changes at the next local midnight, and then not until the year turns", () => {
  const time = new Date(2026, 11, 6, 15, 12).getTime();
  const evening = new Date(2026, 11, 6, 23, 59, 59).getTime();
  const midnight = new Date(2026, 11, 7).getTime();
  expect(nextClock(time, evening)).toBe(midnight);
  expect(clockAt(time, midnight - 1, "en-US")).toMatch(/^3:12/);
  expect(clockAt(time, midnight, "en-US")).toBe("Dec 6");
  expect(nextClock(time, midnight)).toBe(new Date(2027, 0, 1).getTime());
  walk((t) => clockAt(time, t, "en-US"), (t) => nextClock(time, t), time, new Date(2027, 1, 1).getTime());
});

test("across a daylight-saving change, midnight is the local one (a 23- or 25-hour day)", () => {
  // The days around the local zone's changes (none where it keeps one offset): each next midnight is a local 00:00.
  for (let month = 0; month < 12; month++) {
    for (let date = 1; date <= 28; date++) {
      const evening = new Date(2026, month, date, 22).getTime();
      const midnight = nextClock(evening - hour, evening);
      // The next day has begun there, and had not a millisecond before: midnight, or its first hour where the change skips it.
      expect(new Date(midnight).toDateString()).not.toBe(new Date(evening).toDateString());
      expect(new Date(midnight - 1).toDateString()).toBe(new Date(evening).toDateString());
      expect(new Date(midnight).getHours()).toBeLessThanOrEqual(1);
    }
  }
});

test("a span is seconds, then minutes and seconds, then hours and minutes, changing each second, then each minute", () => {
  expect([duration(0), duration(8 * second), duration(65 * second), duration(3599 * second), duration(4500 * second)].map(String)).toEqual(["0s", "8s", "1m 5s", "59m 59s", "1h 15m"]);
  expect(duration(-5)).toBe("0s");
  const start = at - 400;
  expect(nextDuration(start, at)).toBe(start + second);
  expect(nextDuration(start, start + hour + 10 * second)).toBe(start + hour + minute);
  const changes = walk((t) => duration(t - start, "en-US"), (t) => nextDuration(start, t), start, start + 2 * hour);
  expect(changes.length).toBe(3599 + 1 + 59);
});

test("a long age is the language's own words, changing at each whole unit", () => {
  expect(longAgeAt(at, at, "en-US")).toBe("now");
  expect(longAgeAt(at - 10 * second, at, "en-US")).toBe("10 seconds ago");
  expect(longAgeAt(at - day, at, "en-US")).toBe("yesterday");
  expect(longAgeAt(at - 3 * minute, at, "en-US")).toBe("3 minutes ago");
  expect(longAgeAt(at - 2 * day, at, "en-US")).toBe("2 days ago");
  expect(longAgeAt(at - 60 * day, at, "en-US")).toBe("8 weeks ago");
  walk((t) => longAgeAt(at, t, "en-US"), (t) => nextLongAge(at, t), at, at + 3 * day);
});

test("every style follows the locale it is given, with its formatters made once", () => {
  for (const tag of ["en-US", "en-GB", "de-DE", "ja-JP"]) {
    expect(duration(65 * second, tag)).toBe(new Intl.ListFormat(tag, { type: "unit", style: "narrow" }).format([
      new Intl.NumberFormat(tag, { style: "unit", unit: "minute", unitDisplay: "narrow" }).format(1),
      new Intl.NumberFormat(tag, { style: "unit", unit: "second", unitDisplay: "narrow" }).format(5),
    ]));
    expect(ageAt(at - 5 * minute, at, tag)).toBe(new Intl.NumberFormat(tag, { style: "unit", unit: "minute", unitDisplay: "narrow" }).format(5));
    expect(clockAt(Date.UTC(2026, 2, 4, 12), at, tag)).toBe(new Intl.DateTimeFormat(tag, { month: "short", day: "numeric" }).format(Date.UTC(2026, 2, 4, 12)));
  }
});

const settle = () => new Promise<void>((done) => setTimeout(done, 0));
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

test("one timeout serves every reader, for the earliest moment; none once they go", async () => {
  await settle();
  expect(timeline()).toEqual({ readers: 0, armedAt: undefined });
  const reading = signal(true);
  const runs = [0, 0, 0];
  const base = Date.now();
  // Three bindings, due in 40 ms, 1 s and 1 h.
  const dues = [40, second, hour];
  dues.forEach((offset, index) =>
    effect(() => {
      if (!reading()) return;
      now(() => base + offset);
      runs[index]++;
    }),
  );
  await settle();
  expect(timeline()).toEqual({ readers: 3, armedAt: base + 40 });
  await pause(80);
  // The first ran again once, at its moment; it now asks for the same past moment, so it waits for nothing.
  expect(runs).toEqual([2, 1, 1]);
  expect(timeline()).toEqual({ readers: 2, armedAt: base + second });
  reading.set(false);
  await settle();
  expect(timeline()).toEqual({ readers: 0, armedAt: undefined });
});

// The preview's labels, on a manual clock two seconds before a local midnight: a count from 400 ms ago (next change in
// 600 ms), an age of 4m 59s (in 1 s) and a time of day an hour ago (at midnight, in 2 s).
const start = new Date(2026, 11, 6, 23, 59, 58).getTime();
async function labels() {
  const app = await open("./time.preview.tsx", { platform: "macos", width: 600, height: 600, clock: { time: start } });
  const clock = app.clock;
  if (!clock) throw new Error("no manual clock");
  const looks = async (said: string) => {
    await app.press("role:button[Look]");
    await app.waitFor(`text:${said}`, { timeout: 0 });
  };
  return { app, clock, looks };
}

test("each label changes exactly at its moment, on one timeout armed for the earliest, and nothing commits between", async () => {
  const { app, clock, looks } = await labels();
  await app.waitFor("text:took: 0s");
  expect(app.shows("text:age: 4m")).toBe(true);
  expect(app.shows("text:day: 10:59 PM")).toBe(true);
  await looks("readers 3 · armed +600");
  const quiet = app.workCounts().commits;
  await clock.runFor(599);
  expect(app.workCounts().commits).toBe(quiet);
  expect(app.shows("text:took: 0s")).toBe(true);
  await clock.runFor(1);
  expect(app.shows("text:took: 1s")).toBe(true);
  expect(app.shows("text:age: 4m")).toBe(true);
  await clock.runFor(399);
  expect(app.shows("text:age: 4m")).toBe(true);
  await clock.runFor(1);
  expect(app.shows("text:age: 5m")).toBe(true);
  expect(app.shows("text:took: 1s")).toBe(true);
  await clock.runFor(999);
  expect(app.shows("text:day: 10:59 PM")).toBe(true);
  await clock.runFor(1);
  // Midnight: yesterday's time becomes its day.
  expect(app.shows("text:day: Dec 6")).toBe(true);
  expect(app.shows("text:took: 2s")).toBe(true);
  // Next: the count's next second (the age's next minute and the day's new year are later).
  await looks("readers 3 · armed +600");
});

test("no timer is armed once no label is mounted, nor with Times off; a covered label waits", async () => {
  const { app, looks } = await labels();
  await app.waitFor("text:age: 4m");
  await app.press("role:button[Counts]");
  await app.waitFor("text:took: 0s", { state: "gone" });
  await looks("readers 1 · armed +1000");
  await app.press("role:button[Times off]");
  await app.waitFor("text:age: ");
  await looks("readers 0 · idle");
  await app.press("role:button[Times relative]");
  await app.press("role:button[Counts]");
  await app.waitFor("text:took: 0s");
  await looks("readers 3 · armed +600");
  await app.press("role:button[Cover]");
  await looks("readers 0 · idle");
});

test("in the background nothing is armed; back in front every label reads the time at once", async () => {
  const { app, clock, looks } = await labels();
  await app.waitFor("text:took: 0s");
  await app.setLifecycle("inactive");
  // Visible without the focus, labels stay true.
  await looks("readers 3 · armed +600");
  await app.setLifecycle("background");
  await looks("readers 3 · idle");
  const away = app.workCounts().commits;
  await clock.runFor(5000);
  expect(app.workCounts().commits).toBe(away);
  expect(app.shows("text:took: 0s")).toBe(true);
  await app.setLifecycle("active");
  expect(app.shows("text:took: 5s")).toBe(true);
  expect(app.shows("text:age: 5m")).toBe(true);
  expect(app.shows("text:day: Dec 6")).toBe(true);
});
