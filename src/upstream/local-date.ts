// NSH workaround: a local `Date` built across a DST change lands off by the change.
// Ledger: "QuickJS: a local `Date` built across a DST change lands off by the change" (nsh-upstream.md). Upstream: #5483,
// filed 2026-12-10 against the engine (quickjs-ng 0.16 via longbridge/rquickjs; the bug is still on quickjs-ng master, and
// the engine is not in the nsh repo, so no PR). Drop on the NSH release whose engine resolves local times right: delete
// this file and have `calendar.ts` return its `guess`.
//
// nsh 0.9's QuickJS resolves `new Date(y, m, d)` with the offset in force at the wrong instant, so in zones east of UTC
// whose change falls near midnight (Sydney, Auckland, Lord Howe) and where it falls at midnight (Santiago) the "midnight"
// it gives is half an hour or an hour off. Converting an instant to local time is right, so the guess is checked with it
// and, when wrong, the boundary is found by bisection.

const hour = 3_600_000;

/**
 * The first instant after `at` for which `moved` holds, given a `guess` the engine believes is it: the guess where
 * `moved` agrees (it holds there and not an instant before), else found by bisection.
 */
export function firstAfter(at: number, guess: number, moved: (time: number) => boolean) {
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
