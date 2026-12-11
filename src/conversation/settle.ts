// The first commit after a switch. A conversation is one mounted shell whose session is data, so a switch builds the
// transcript's rows and nothing else: not all of a long session's turns, only those the reader lands on, and the rest
// once that has settled (`Conversation`'s `settled`). What the first commit draws does not depend on how long the session is.

/** Turns the first commit after a switch draws: the screen's worth, and a little over it. */
export const firstTurns = 10;

/** Turns before the one at the reader's place that are drawn with it, so a short scroll back up has rows under it. */
const above = 1;

/**
 * The turns of `turns` the first commit draws: `count` turns from just above `row` (the first turn on screen where the
 * reader left the session), or the last `count` where there is none held (a session opened at its end).
 */
export function firstWindow<T extends { key: string }>(turns: readonly T[], row?: string, count = firstTurns): readonly T[] {
  const at = row === undefined ? -1 : turns.findIndex(({ key }) => key === row);
  if (at < 0) return turns.length <= count ? turns : turns.slice(-count);
  const from = Math.max(0, at - above);
  return turns.slice(from, from + count);
}
