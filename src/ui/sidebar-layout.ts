// The sidebar's layout, decided by the room the window has (`stacked()`, src/ui/space.tsx), never by the device:
// - Side by side: a hideable sidebar beside the session, of a width the user can drag.
// - Stacked (a phone in portrait, a narrow window): the sessions in a drawer over the page (`sessions-drawer.tsx`).
// Persisted under the Storage key "sidebar".
import { effect, signal, token, untracked } from "nsh";
import { z } from "zod";
import { persisted } from "../lib/persisted";
import { feedback } from "./feedback";
import { glide, settle } from "./motion";
import { stacked } from "./space";
import { gap } from "./title-bar";

/** The desktop's sidebar: shown (Mod+B) and the width the user gave it (until then the theme's). */
const layout = persisted<{ shown: boolean; width?: number }>("sidebar", { shown: true }, z.object({ shown: z.boolean(), width: z.number().optional() }));
/** The layout while its edge is dragged: kept once the drag ends. */
const dragged = signal<{ shown: boolean; width?: number }>();
const current = () => dragged() ?? layout();
const sidebarShown = () => current().shown;
export const sidebarWidth = () => current().width ?? token("sidebar-width");

/** The sessions over the page, stacked: the drawer is open. */
export const drawerOpen = signal(false);
export const closeDrawer = () => drawerOpen.set(false);
/** The drawer's next change is a keystroke's (Mod+B, Escape): it shows or goes at once, as nothing a key does waits on
 * motion. The drawer reads it with the change and clears it. */
export const drawerKeyed = signal(false);
const keyDrawer = (open: boolean) => {
  drawerKeyed.set(true);
  drawerOpen.set(open);
};
/** Escape over the drawer: shut at once. */
export const escapeDrawer = () => keyDrawer(false);
// The drawer belongs to the stacked layout: a window that widens shuts it, and a narrowed one starts shut.
effect(() => (stacked(), untracked(closeDrawer)));
/** Whether the sidebar is beside the session now (side by side, and not hidden). */
export const sidebarDocked = () => sidebarShown() && !stacked();
/** The sidebar is a drawer over the session (stacked), not beside it. */
export const drawer = () => stacked();

/** The sidebar is going: its content stays laid out, clipped by its closing frame, until the slide settles. */
const leaving = signal(false);
let left: ReturnType<typeof setTimeout> | undefined;
/** The sidebar's content is laid out: beside the session, or sliding away from it. Else it takes no part in layout,
 * focus or the accessibility tree (a hidden subtree still takes Tab on GTK), and comes back as it was (its scroll, what
 * it had open). */
export const sidebarLaidOut = () => sidebarDocked() || leaving();

/** What the sidebar and its edge take from the panes beside it: docked, its width and half a gap (its edge), else a gap. */
const sideRoom = () => untracked(() => (sidebarDocked() ? sidebarWidth() + gap() / 2 : gap()));

/** The sidebar's frame moving: a `glide`, whose layout animation springs the commit's frames on the UI thread from one
 * layout, so the pane beside it moves without being laid out again each frame (its text follows its width per frame:
 * `Reflows`). Nothing fades. From the pointer and the keyboard alike: Mod+B slides it as its button does. */
function slideSidebar(change: () => void) {
  const was = untracked(sidebarDocked);
  const before = sideRoom();
  glide(change, { keys: true, widens: () => before - sideRoom() });
  if (!was || untracked(sidebarDocked)) return;
  leaving.set(true);
  clearTimeout(left);
  left = setTimeout(() => leaving.set(false), settle);
}

const setSidebarShown = (shown: boolean) => layout.update((was) => ({ ...was, shown }));
/** Shows or hides the sidebar: docked, it slides in or out beside the pane (`slideSidebar`), from its button, Mod+B, the
 * palette or the menu bar alike; stacked, a key shows or shuts the drawer at once. */
export const toggleSidebar = () => (drawer() ? keyDrawer(!drawerOpen()) : slideSidebar(() => setSidebarShown(!sidebarShown())));
/** Shows or hides the sidebar from its button: docked, as `toggleSidebar`; stacked, the drawer slides as under the
 * finger. */
export const pressSidebar = () => (drawer() ? drawerOpen.set(!drawerOpen()) : toggleSidebar());

/** A drag of the sidebar's edge: follows within the theme's range, snaps shut below half its smallest width and open
 * again past it. Kept when it ends. The edge follows the pointer 1:1; only the snap slides, since there the sidebar's
 * frame jumps by its whole smallest width while the pointer moves a step. */
export function dragSidebar() {
  const start = sidebarShown() ? sidebarWidth() : 0;
  return {
    move(dx: number) {
      const width = start + dx;
      const min = token("sidebar-min");
      const open = width >= min / 2;
      const next = { shown: open, width: open ? Math.min(Math.max(width, min), token("sidebar-max")) : untracked(current).width };
      if (open === untracked(current).shown) dragged.set(next);
      else slideSidebar(() => (dragged.set(next), feedback.snapped()));
    },
    end() {
      const last = dragged();
      dragged.set(undefined);
      if (last) layout.set(last);
    },
  };
}

/** The sidebar back at the theme's width (a double press on its edge). */
export const resetSidebar = () => layout.set({ shown: true });
/** The sidebar's edge moved by `dx` at once (a screen reader's adjust), as a drag that ends there would. */
export function nudgeSidebar(dx: number) {
  const drag = dragSidebar();
  drag.move(dx);
  drag.end();
}
