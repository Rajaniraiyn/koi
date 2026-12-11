// What the user opened and closed in a session's conversation: a turn's steps, a row's detail. The conversation's list
// reuses its cells for other turns and a session's view goes when another session shows, so this lives in data keyed
// by session, then by id (a tool group's key, a call's id), in memory like the scroll places (`position.ts`). Only
// explicit choices are kept; without one, the caller's default holds.
import { cleanup, type Signal, signal } from "nsh";
import { budgetsFor } from "../lib/budgets";
import { display } from "../theme/preferences";
import { recent } from "./recent";
import type { ToolScope } from "./scope";

type Scope = ReturnType<typeof ToolScope>;

/** One session's explicit choices: what each id was set to, and a signal per id that a row has read, so a choice wakes its own row alone. */
type Choices = { values: Map<string, boolean>; cells: Map<string, Signal<boolean | undefined>> };

// The recent sessions' only.
const sessions = recent<string, Choices>(64);
const keyOf = (scope: Scope) => (scope ? `${scope.host.id}\n${scope.session}` : "");
const choicesOf = (scope: Scope) => {
  const key = keyOf(scope);
  return sessions.get(key) ?? sessions.set(key, { values: new Map(), cells: new Map() });
};

/** The session's choices: `opened(id)` is the explicit one, if any (a row reads its own id's); `choose` sets it. */
export function disclosure(scope: Scope) {
  const choices = choicesOf(scope);
  return {
    opened: (id: string): boolean | undefined => {
      let cell = choices.cells.get(id);
      if (!cell) choices.cells.set(id, (cell = signal<boolean | undefined>(choices.values.get(id))));
      return cell();
    },
    choose: (id: string, open: boolean) => {
      choices.values.set(id, open);
      choices.cells.get(id)?.set(open);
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

/** Lets `toggleSteps` reach this conversation's turn being read, until the caller's owner goes. */
export function onToggleSteps(scope: Scope, toggle: () => void) {
  const key = keyOf(scope);
  togglers.set(key, toggle);
  cleanup(() => togglers.get(key) === toggle && togglers.delete(key));
}

/** Opens or closes the steps of the turn being read in a session's shown conversation. */
export function toggleSteps(scope: Scope) {
  const toggle = togglers.get(keyOf(scope));
  if (!toggle) return;
  sudden.set(true);
  toggle();
  setTimeout(() => sudden.set(false));
}
