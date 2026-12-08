// Workarounds for nsh 0.8.1's `DockArea`: a panel whose tab group the area drops while the panel stays takes no more
// presses. dock.test.tsx has a regression test for each; drop them once nsh fixes this.
// 1. The area gives ids to nodes of a layout the app passes, and tidies it (a split left with one child goes), but reports
//    nothing: an app-written layout makes its groups again on the next pass, and the app never hears of the tidying.
//    `adoptIds` takes the area's own layout, ids, shape and all.
// 2. Moving the center's last panel out leaves it deaf. `holdCenter` keeps a launcher there so the center keeps a group.
// 3. A panel whose group changes its place in the tree leaves its content deaf: dropped on a group's edge (into the
//    group the drop splits off), or left alone when the split it was in collapses round it (a tab dropped among another
//    group's tabs keeps its presses, but is caught too). `replaced` names those panels, and the dock builds their content
//    again where they are now.
import { context, type Accessor } from "nsh";
import type { DockAreaLayout, DockAreaRef, DockNode } from "nsh/base";
import { append, identified, keysIn, keysOf, regionIn, regions } from "./layout";

/** Rebuild a browser's Rust controls on a move while its native web view stays mounted. */
export const DockRevision = context<Accessor<number>>(() => 0);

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

/** Each panel's place in `layout`: its region and the ids of the nodes from there down to its group. */
function places(layout: DockAreaLayout) {
  const found = new Map<string, string>();
  const walk = (node: DockNode, path: string) => {
    const here = `${path}/${node.id ?? "?"}`;
    if (node.type === "tabs") node.panels.forEach((key) => found.set(key, here));
    else node.children.forEach((child) => walk(child, here));
  };
  for (const region of regions) {
    const node = regionIn(layout, region);
    if (node) walk(node, region);
  }
  return found;
}

/** The panels in both layouts whose place changed between them; none while `was` is the app's own, still without the
 * area's ids. */
export function replaced(was: DockAreaLayout, next: DockAreaLayout): string[] {
  if (!identified(was)) return [];
  const [before, after] = [places(was), places(next)];
  return [...after].flatMap(([key, place]) => (before.has(key) && before.get(key) !== place ? [key] : []));
}
