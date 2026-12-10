// NSH workaround: action bindings take no `overFocused`, and every keymap change rebuilds the platform's shortcuts whole.
// Ledger: "Keymap: action bindings take no `overFocused` and no `when: \"always\"`" (#5422, PR #5439, merged 2026-12-10) and
// "Keymap: every bind and unbind re-sends the whole keymap, and GTK rebuilds all its shortcuts for each" (#5385, closed
// by PR #5436, merged 2026-12-10) (nsh-upstream.md). Drop on the first NSH release that includes both: delete this file,
// and have the composer bind each handled action's keys itself (`composer/composer.tsx`, the one caller).
//
// The composer's rich editor keeps keys from the menu bar and from action bindings while it has focus, so the app's
// chords must be bound over it; and each change of the keymap rebuilds the platform's shortcuts whole (GTK's controller of
// some 300): a key at a time, unbound and bound again as the focus and the composer's controls came and went, put 60
// rebuilds in one frame and held the sidebar's slide nine frames.
import { computed, keymap } from "nsh";
import { type Action, handledChords, runHandled } from "../lib/keys";

/** The keys over the focused composer, each with the action it runs: every handled action's. A handler that comes or goes
 * for an action already handled leaves the set as it was. */
const composerChords = computed(handledChords, { equals: (was, now) => was.length === now.length && was.every((chord, n) => chord.keystroke === now[n].keystroke && chord.action === now[n].action) });

/**
 * Binds the handled actions' keys over the focused composer, as its rich editor keeps them otherwise; returns the
 * unbinding. One change of the keymap for the whole set, made again only when the set changes. A key runs its action's
 * newest handler, read as it is pressed.
 */
export function overComposer() {
  const run = (action: Action) => () => runHandled(action);
  return keymap.bind(Object.fromEntries(composerChords().map((chord) => [chord.keystroke, run(chord.action)])), { when: "always", overFocused: true });
}
