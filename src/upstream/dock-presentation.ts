// NSH workaround: a dock opened in the full presentation then made compact by the same change is never presented.
// Ledger: "DockArea: a dock opened in the full presentation then made compact by the same change is never presented"
// (nsh-upstream.md). Upstream: #5386, filed 2026-12-10; the maintainer confirmed it is the documented rule ("entering or
// leaving the compact presentation presents nothing") and described this workaround; an "open and present" API needs
// agreement, a PR is welcome. Drop when the area presents a requested dock itself: delete this file and its call in
// `panels/dock.tsx`.
import type { DockAreaRef } from "nsh/base";
import type { Side } from "../panels/layout";

/**
 * Asks a compact area to present the dock at `side`, after the new layout is in the area's props (entering compact
 * clears the presentation, so an open written with the layout is lost). Where the request is the intent, never on every
 * switch, which a narrowing window would then present too. A full presentation shows the dock as laid out: nothing to ask.
 */
export function presentCompactDock(area: DockAreaRef | undefined, side: Side | undefined, compact: boolean) {
  if (side && compact) area?.setDockOpen(side, true);
}
