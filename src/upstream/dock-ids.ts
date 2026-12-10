// NSH workaround: a DockArea gives an app-written layout new ids on every pass.
// Ledger: "DockArea: an app-written layout gets new ids on every pass" (nsh-upstream.md). Upstream: #4808, fixed by #4809,
// merged 2026-12-09 and shipped after 0.9.0: drop on the NSH release after 0.9.0 (delete this file, its call in
// `panels/dock.tsx`, and the comment in `panels/layout.ts`; `dock.test.tsx` has its regression test).
//
// A node of a layout the app writes without an id gets a new id on every pass the area takes, so the group is made
// again each time Koi writes the layout (a zoom on it ends, the ids the area's methods take go stale). `adoptIds` takes
// the area's own layout once it has given the ids.
import type { DockAreaLayout, DockAreaRef } from "nsh/base";
import { keysOf, type Side } from "../panels/layout";

/** Once the area has an app-written `layout`, passes `adopt` the area's own (the same panels, with ids, tidied as the
 * area tidies) when it differs. The docks' sizes stay `layout`'s: the area reports the size it fitted to its room,
 * where the layout keeps the one the user chose. */
export function adoptIds(area: DockAreaRef | undefined, layout: DockAreaLayout, adopt: (own: DockAreaLayout) => void) {
  if (!area) return;
  // After the turn: the area takes the layout once the dock's props are passed.
  queueMicrotask(() =>
    void area.layout().then((reported) => {
      // Its left dock is where the dock parks other conversations' pages, never the layout's own.
      const { left: _, ...rest } = reported;
      const sized = (side: Side) => {
        const dock = rest[side];
        return dock && { ...dock, size: layout[side]?.size ?? dock.size };
      };
      const own: DockAreaLayout = { ...rest, right: sized("right"), bottom: sized("bottom") };
      if (keysOf(own).join("\n") === keysOf(layout).join("\n") && JSON.stringify(own) !== JSON.stringify(layout)) adopt(own);
    }),
  );
}
