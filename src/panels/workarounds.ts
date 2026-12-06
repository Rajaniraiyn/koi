// What Koi does for nsh 0.8.1's `DockArea` beyond what its docs ask, in one
// place. Both come from one fault: a panel whose tab group the area drops
// while the panel stays (its content moved into another group) takes no more
// presses. dock.test.tsx holds a regression test for each ("with a panel open
// the conversation still takes presses", "the palette moves the conversation
// into the side panel and back"); drop each once nsh fixes the fault.
//
// 1. The area makes its groups from the layout's ids, and assigns an id to a
//    node without one each time it is given the layout (`Area::from_layout`,
//    nsh-base/src/dock/value.rs, and the center's root split, made in
//    `install_root`), but reports nothing for a layout the app passes. So a
//    layout the app wrote (the first, or one with a group it added) makes
//    its groups again the next time it is passed, and their panels go deaf.
//    `adoptIds` takes the area's own layout, ids and all, after each such one.
// 2. Moving the center's last panel out of it (the conversation into a dock)
//    leaves the moved panel deaf, ids or not. `holdCenter` puts a launcher
//    there first, so the center always keeps a group: an empty dock's offer of
//    what to open, the center's too.
import type { DockAreaLayout, DockAreaRef } from "nsh/base";
import { append, identified, keysIn, keysOf } from "./layout";

/**
 * Once the area has `layout` (a layout the app wrote, without the ids the area gave its nodes), passes the area's
 * own, the same panels in the same places, to `adopt`. Does nothing for a layout that came from the area.
 */
export function adoptIds(area: DockAreaRef | undefined, layout: DockAreaLayout, adopt: (own: DockAreaLayout) => void) {
  if (!area || identified(layout)) return;
  // After the turn: the area takes the layout once the dock's props are passed.
  queueMicrotask(() =>
    void area.layout().then((own) => {
      if (keysOf(own).join("\n") === keysOf(layout).join("\n")) adopt(own);
    }),
  );
}

/** `state` with the panel `holder` makes (a launcher, by its key) in the center when nothing else is left there. */
export function holdCenter<P, T extends { layout: DockAreaLayout; panels: Record<string, P> }>(state: T, holder: () => [string, P]): T {
  if (keysIn(state.layout.center).length) return state;
  const [key, panel] = holder();
  return { ...state, layout: append(state.layout, key, "center", () => 0), panels: { ...state.panels, [key]: panel } };
}
