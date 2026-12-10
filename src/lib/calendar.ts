// The local calendar's boundaries: the first instant of the next day and of the next year, in the device's zone.
//
// Workaround (nsh-upstream.md, "QuickJS: a local `Date` built across a DST change lands off by the change"): nsh 0.9's
// QuickJS resolves `new Date(y, m, d)` with the offset in force at the wrong instant, so in zones east of UTC whose
// change falls near midnight (Sydney, Auckland, Lord Howe) and where it falls at midnight (Santiago) the "midnight" it
// gives is half an hour or an hour off. Converting an instant to local time is right, so the guess is checked with it and,
// when wrong, the boundary is found by bisection. Drop the check (keep `guess`) once the engine resolves local times right.

const hour = 3_600_000;

/** The first instant after `at` for which `moved` holds, given a `guess` the engine believes is it. */
function firstAfter(at: number, guess: number, moved: (time: number) => boolean) {
  if (guess > at && moved(guess) && !moved(guess - 1)) return guess;
  let low = at;
  let high = Math.max(guess, at + 1);
  while (!moved(high)) high += hour;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (moved(middle)) high = middle;
    else low = middle;
  }
  return high;
}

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
