// NSH workaround: a Popover never shortens its popup to the room it reports.
// Ledger: "Popover never shortens its popup to the room it reports" (nsh-upstream.md). Upstream: #5402, filed 2026-12-10;
// PR #5440 open; the maintainer agrees the gap is real (reusing Menu's mechanism is the right shape) but the API needs
// their agreement. Drop on the NSH release with an opt-in that clamps the popup to `available`: delete this file and its
// use in `ui/picker.tsx`, passing the ceiling as the popup's `maxHeight`.
import { signal } from "nsh";

/**
 * Keeps a popup within the room nsh places it in: `onPosition`'s `available.height` into `popupStyle.maxHeight` (the
 * maintainer's own approach), under an own `ceiling` (points) if it has one. Spread `place` into `onPosition` and `style`
 * into `popupStyle`; read `style` in a binding.
 */
export function fitPopupToRoom(ceiling: () => number | undefined) {
  const room = signal(Number.POSITIVE_INFINITY);
  const maxHeight = () => Math.min(ceiling() ?? Number.POSITIVE_INFINITY, room());
  return {
    /** The room nsh reports on the popup's side. */
    place: (available: { height: number }) => room.set(available.height),
    style: () => (Number.isFinite(maxHeight()) ? { maxHeight: maxHeight() } : undefined),
  };
}
