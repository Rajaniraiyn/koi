import { type Accessor, cleanup, signal, untracked } from "nsh";

/**
 * A clock that ticks every `period` ms only while a binding or effect reads it. Reading it inside one also keeps the
 * timer running until that reader reruns or goes away; with no reader left the timer stops (a beat later, so a reader
 * that reruns in place does not restart it). A reader that arrives after a pause sees the time at once.
 */
export function ticker(period: number): Accessor<number> {
  const now = signal(Date.now());
  let readers = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopping = false;
  return () => {
    readers++;
    if (timer === undefined) {
      untracked(() => now.set(Date.now()));
      timer = setInterval(() => now.set(Date.now()), period);
    }
    cleanup(() => {
      if (--readers > 0 || stopping) return;
      stopping = true;
      setTimeout(() => {
        stopping = false;
        if (readers > 0 || timer === undefined) return;
        clearInterval(timer);
        timer = undefined;
      }, 0);
    });
    return now();
  };
}

export const second = ticker(1000);
