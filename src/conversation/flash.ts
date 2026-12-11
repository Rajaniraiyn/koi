// A turn the reader was brought to, marked for a moment: the one wash the thread shows (`bg-selected`, the selection's tonal fill),
// held for `hold` ms and let go. A signal for each turn that reads it (`is`), so a flash wakes the one row it marks; at most one
// signal per turn the conversation drew, dropped with it.
import { cleanup, type Signal, signal } from "nsh";

/** Ms the mark stays: long enough to find the place after a jump, short enough not to be left as a selection. */
export const hold = 1600;

export function flasher() {
  const flags = new Map<string, Signal<boolean>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let marked: string | undefined;
  const flag = (key: string) => {
    let found = flags.get(key);
    if (!found) flags.set(key, (found = signal(false)));
    return found;
  };
  const stop = () => {
    clearTimeout(timer);
    if (marked !== undefined) flag(marked).set(false);
    marked = undefined;
  };
  cleanup(stop);
  return {
    /** Whether turn `key` is marked (tracked by that turn alone). */
    is: (key: string) => flag(key)(),
    /** Lets the mark go now (the session shown changed). */
    stop,
    /** Marks turn `key`; the mark before it goes. */
    flash(key: string) {
      stop();
      marked = key;
      flag(key).set(true);
      timer = setTimeout(stop, hold);
    },
  };
}
