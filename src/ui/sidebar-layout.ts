// The sidebar's layout, decided by the room the window has (`stacked()`, src/ui/space.tsx), never by the device:
// - Side by side: a hideable sidebar beside the session, of a width the user can drag.
// - Stacked (a phone in portrait, a narrow window): the sessions in a drawer over the page (`sessions-drawer.tsx`).
// Persisted under the Storage key "sidebar".
import { effect, signal, token, untracked } from "nsh";
import { z } from "zod";
import { persisted } from "../lib/persisted";
import { feedback } from "./feedback";
import { glide, glides, settle } from "./motion";
import { stacked } from "./space";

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

/** The sidebar is moving, in or out, and its content is laid out for it while its frame is narrower than the content:
 * coming in, from a frame before its slide starts; going, until its slide settles. */
const moving = signal(false);
let settled: ReturnType<typeof setTimeout> | undefined;
/** The sidebar's content is laid out: beside the session, or moving. Else it takes no part in layout, focus or the
 * accessibility tree (a hidden subtree still takes Tab on GTK), and comes back as it was (its scroll, what it had open). */
export const sidebarLaidOut = () => sidebarDocked() || moving();

/** The sidebar's frame moving: a `glide`, whose layout animation springs the commit's frames on the UI thread from one
 * layout, the pane beside it holding its content's width as it narrows (`Steady`). Nothing fades, and nothing is laid
 * out per frame. */
function slideSidebar(change: () => void) {
  if (!glides()) return change();
  moving.set(true);
  clearTimeout(settled);
  glide(change);
  settled = setTimeout(() => moving.set(false), settle);
}

/** A press brings the sidebar in two frames after its content is laid out (in its closed frame, unseen), so the slide's
 * first frames carry no layout of the session list; it takes it away at once. */
let arriving = false;
function pressDocked() {
  if (untracked(sidebarDocked) || !glides()) return slideSidebar(toggleSidebar);
  if (arriving) return;
  arriving = true;
  moving.set(true);
  clearTimeout(settled);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      arriving = false;
      slideSidebar(() => setSidebarShown(true));
    }),
  );
}

/** Shows or hides the sidebar, at once: a keystroke's (Mod+B, the palette, the menu bar), which never waits on motion. */
const setSidebarShown = (shown: boolean) => layout.update((was) => ({ ...was, shown }));
export const toggleSidebar = () => (drawer() ? keyDrawer(!drawerOpen()) : setSidebarShown(!sidebarShown()));
/** Shows or hides the sidebar from its button: docked, it slides in or out beside the pane (`slideSidebar`); stacked,
 * the drawer slides as under the finger. */
export const pressSidebar = () => (drawer() ? drawerOpen.set(!drawerOpen()) : pressDocked());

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
