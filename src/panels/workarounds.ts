// Workarounds for nsh 0.8.1's `DockArea`: a panel whose tab group the area drops while the panel stays takes no more
// presses. dock.test.tsx has a regression test for each; drop them once nsh fixes this.
// 1. The area gives ids to nodes of a layout the app passes but reports nothing, so an app-written layout makes its
//    groups again on the next pass. `adoptIds` takes the area's own layout, ids and all.
// 2. Moving the center's last panel out leaves it deaf. `holdCenter` keeps a launcher there so the center keeps a group.
import type { DockAreaLayout, DockAreaRef } from "nsh/base";
import { append, identified, keysIn, keysOf } from "./layout";

/** Once the area has an app-written `layout`, passes the area's own (same panels, with ids) to `adopt`. */
export function adoptIds(area: DockAreaRef | undefined, layout: DockAreaLayout, adopt: (own: DockAreaLayout) => void) {
  if (!area || identified(layout)) return;
  // After the turn: the area takes the layout once the dock's props are passed.
  queueMicrotask(() =>
    void area.layout().then((own) => {
      if (keysOf(own).join("\n") === keysOf(layout).join("\n")) adopt(own);
    }),
  );
}

/** `state` with the panel `holder` makes in the center when nothing else is left there. */
export function holdCenter<P, T extends { layout: DockAreaLayout; panels: Record<string, P> }>(state: T, holder: () => [string, P]): T {
  if (keysIn(state.layout.center).length) return state;
  const [key, panel] = holder();
  return { ...state, layout: append(state.layout, key, "center", () => 0), panels: { ...state.panels, [key]: panel } };
}
