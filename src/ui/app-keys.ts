// The composer's editor takes every key over a focused component, so chords are rebound over it only
// while it has focus (else they would take Ctrl+D/J/K from a terminal's shell). Plain keys and Escape stay the editor's.
import { cleanup, type KeyBindingOptions, keymap, signal } from "nsh";

type Chord = { keystroke: string; run: () => void };
const chords = signal<Chord[]>([]);

/** `keymap.bind`, also bound over the composer while it has focus. Returns the unbinding. */
export function appKey(keystroke: string, run: () => void, options?: KeyBindingOptions) {
  const chord = { keystroke, run };
  chords.update((all) => [...all, chord]);
  const unbind = keymap.bind(keystroke, run, options);
  const off = () => (chords.update((all) => all.filter((each) => each !== chord)), unbind());
  cleanup(off);
  return off;
}

/** Binds over the composer only, where something else owns the chord elsewhere (macOS's menu bar). */
export function composerKey(keystroke: string, run: () => void) {
  const chord = { keystroke, run };
  chords.update((all) => [...all, chord]);
  const off = () => chords.update((all) => all.filter((each) => each !== chord));
  cleanup(off);
  return off;
}

/** Binds every chord over the focused text area; returns the unbinding. */
export function overComposer() {
  const unbind = chords().map(({ keystroke, run }) => keymap.bind(keystroke, run, { when: "always", overFocused: true }));
  return () => unbind.forEach((off) => off());
}
