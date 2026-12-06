// The app's chords (Mod+K, Mod+J, Mod+Shift+M…) while the composer has the
// focus. The composer's rich editor, like any focused component, takes every
// key no binding takes over it (`overFocused`), so while it has the focus the
// chords recorded here are bound again over it, and only then: bound over
// every focus they would take Ctrl+D, Ctrl+J and Ctrl+K from a terminal's
// shell on Linux and Windows. Plain keys and Escape are never recorded: the
// text area keeps them.
import { cleanup, type KeyBindingOptions, keymap, signal } from "nsh";

type Chord = { keystroke: string; run: () => void };
const chords = signal<Chord[]>([]);

/** Binds `keystroke` (a chord with Mod, Ctrl, Alt or Cmd) as `keymap.bind` does, and over the composer while it has the focus; returns the unbinding (with the component it is bound in, too). */
export function appKey(keystroke: string, run: () => void, options?: KeyBindingOptions) {
  const chord = { keystroke, run };
  chords.update((all) => [...all, chord]);
  const unbind = keymap.bind(keystroke, run, options);
  const off = () => (chords.update((all) => all.filter((each) => each !== chord)), unbind());
  cleanup(off);
  return off;
}

/** Records `keystroke` for the composer alone, where something else owns it everywhere else (macOS's menu bar, whose shortcuts reach no focused component); returns the unrecording. */
export function composerKey(keystroke: string, run: () => void) {
  const chord = { keystroke, run };
  chords.update((all) => [...all, chord]);
  const off = () => chords.update((all) => all.filter((each) => each !== chord));
  cleanup(off);
  return off;
}

/** Binds every chord over the focused text area (in the composer's effect while it has the focus, run again as chords come and go); returns the unbinding. */
export function overComposer() {
  const unbind = chords().map(({ keystroke, run }) => keymap.bind(keystroke, run, { when: "always", overFocused: true }));
  return () => unbind.forEach((off) => off());
}
