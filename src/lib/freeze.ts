// A source that stops waking its readers while it is hidden. nsh has no way to suspend a subtree whose effects keep running
// behind `display: none` (ledger: "No hidden/inactive subtree mode"), so a view kept mounted behind another reads what it
// shows through this: the source is read only while `visible`, and a hidden view holds what it last showed. Hidden, nothing
// subscribes to the source, so its changes cost the view nothing; shown, the latest value is applied once.
import { effect, signal, untracked } from "nsh";

/**
 * `source` as it was when `visible` last was true, and the latest as soon as it is again. Until the source has a value
 * (a read still going) it is followed even while hidden, so a view made hidden (prewarmed) comes up with its data.
 */
export function freezeWhileHidden<T>(source: () => T, visible: () => boolean): () => T | undefined {
  const held = signal<T | undefined>(undefined);
  effect(() => {
    if (visible() || untracked(held) === undefined) held.set(source());
  });
  return held;
}
