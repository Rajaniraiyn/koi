// NSH workaround: a press outside a view (not an `Overlay`) has no event.
// Ledger: "A press outside a view (not an `Overlay`) has no event" (nsh-upstream.md). Upstream: #5374, filed 2026-12-10,
// open. Drop on the NSH release with `onPressOutside` on any view: delete this file, its call in `lib/input.ts`, and have
// the composer tray (`composer/tray.tsx`, the one caller) close on its own `onPressOutside`.
//
// An in-flow surface that opens in place (the composer tray's deck, fanned over a short room) must close on a press
// outside it, as a popover does, but stays in its parent's layout, so it cannot be an `Overlay`. The root hears every
// press at its `onTouchStartCapture` (`inputListeners`) and reports it here; the surface marks its own presses with its
// own capture handler and checks the mark a turn later (the order of an ancestor's and a descendant's capture handlers
// is not documented as fixed across platforms).

const pressWatchers = new Set<() => void>();

/** Hears every press the root's listeners hear (a finger's, a pen's, a mouse button's), before the views under it take
 * it: a surface that closes on a press outside it marks its own presses and closes on the others. Returns its stop. */
export function onAnyPress(listener: () => void): () => void {
  pressWatchers.add(listener);
  return () => pressWatchers.delete(listener);
}

/** The root heard a press: tells the watchers. */
export function pressHeard() {
  for (const watcher of pressWatchers) watcher();
}
