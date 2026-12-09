// Workarounds for nsh 0.9.0's `DockArea`. dock.test.tsx has a regression test for each; drop them once nsh fixes these.
// 1. The area gives ids to nodes of a layout the app passes, and tidies it (a split left with one child goes), but reports
//    nothing: an app-written layout makes its groups again on the next pass, and the app never hears of the tidying.
//    `adoptIds` takes the area's own layout, ids, shape and all. (nsh#4809, after 0.9.0, keeps the ids; the tidying
//    still goes unreported.)
// 2. Moving the center's last panel out leaves it deaf. `holdCenter` keeps a launcher there so the center keeps a group.
import type { DockAreaLayout, DockAreaRef } from "nsh/base";
import { append, keysIn, keysOf } from "./layout";

/** Once the area has an app-written `layout`, passes the area's own (same panels, with ids, as the area tidied it) to
 * `adopt` when it differs. */
export function adoptIds(area: DockAreaRef | undefined, layout: DockAreaLayout, adopt: (own: DockAreaLayout) => void) {
  if (!area) return;
  // After the turn: the area takes the layout once the dock's props are passed.
  queueMicrotask(() =>
    void area.layout().then((reported) => {
      // Its left dock is where the dock parks other conversations' pages, never the layout's own.
      const { left: _, ...own } = reported;
      if (keysOf(own).join("\n") === keysOf(layout).join("\n") && JSON.stringify(own) !== JSON.stringify(layout)) adopt(own);
    }),
  );
}

/** `state` with the panel `holder` makes in the center when nothing else is left there. */
export function holdCenter<P, T extends { layout: DockAreaLayout; panels: Record<string, P> }>(state: T, holder: () => [string, P]): T {
  if (keysIn(state.layout.center).length) return state;
  const [key, panel] = holder();
  return { ...state, layout: append(state.layout, key, "center", () => 0), panels: { ...state.panels, [key]: panel } };
}
