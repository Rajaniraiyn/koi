// What the user opened and closed in a session's conversation: a turn's steps, a row's detail. The conversation is one
// shell whose session is data and its list reuses its cells for other turns, so the choices live in the session's view
// (`lib/view-state.ts`, in memory like the scroll places), by row id (a tool group's key, a call's id). Only explicit
// choices are kept; without one, the caller's default holds.
import { type Signal, signal } from "nsh";
import { budgetsFor } from "../lib/budgets";
import { type SessionView, sessionViews } from "../lib/view-state";
import { display } from "../theme/preferences";
import type { ToolScope } from "./scope";

type Scope = ReturnType<typeof ToolScope>;

/** A signal per id a row has read, so a choice wakes its own row alone. The choices are the view's data; these are the rows' reads of it, which go with the view. */
const cells = new WeakMap<SessionView, Map<string, Signal<boolean | undefined>>>();
const keyOf = (scope: Scope) => (scope ? `${scope.host.id}\n${scope.session}` : "");
const cellsOf = (view: SessionView) => cells.get(view) ?? cells.set(view, new Map()).get(view)!;

/** The session's choices: `opened(id)` is the explicit one, if any (a row reads its own id's); `choose` sets it. */
export function disclosure(scope: Scope) {
  const view = sessionViews.of(keyOf(scope));
  const reads = cellsOf(view);
  return {
    opened: (id: string): boolean | undefined => {
      let cell = reads.get(id);
      if (!cell) reads.set(id, (cell = signal<boolean | undefined>(view.opened.get(id))));
      return cell();
    },
    choose: (id: string, open: boolean) => {
      view.opened.set(id, open);
      reads.get(id)?.set(open);
    },
  };
}

/** The most steps a group opens by default (`Budgets.groupOpen`, by the session's source): a longer one (a turn of dozens of
 * calls) draws as its summary row until its reader opens it, so a turn costs the rows of what was asked for, not of
 * everything it did. */
export const openByDefault = (scope: Scope) => budgetsFor(scope ? scope.host : { remote: false }).groupOpen;

/** Whether the group's `count` steps are open, as chosen, or as Settings › Appearance says for a group not longer than `openByDefault`. */
export const stepsOpen = (scope: Scope, group: string, count = 0) => disclosure(scope).opened(group) ?? (display().expandTools && count <= openByDefault(scope));

// The shown conversation of each session flips the steps of the turn being read (`toggleSteps`).
const togglers = new Map<string, () => void>();

// A flip from a shortcut, a menu or the command palette is instant: a keyboard action shows its result at once rather
// than playing it. A log's reveal reads this as its `open` changes, in the same update; the next turn clears it.
const sudden = signal(false);
/** Whether a log opening or closing now plays its reveal: a press on its row does, a keyboard command does not. */
export const reveals = () => !sudden();

/** Lets `toggleSteps` reach the turn being read in the conversation that shows `scope`'s session; the answer ends that (an effect's cleanup). */
export function onToggleSteps(scope: Scope, toggle: () => void) {
  const key = keyOf(scope);
  togglers.set(key, toggle);
  return () => void (togglers.get(key) === toggle && togglers.delete(key));
}

/** Opens or closes the steps of the turn being read in a session's shown conversation. */
export function toggleSteps(scope: Scope) {
  const toggle = togglers.get(keyOf(scope));
  if (!toggle) return;
  sudden.set(true);
  toggle();
  setTimeout(() => sudden.set(false));
}
