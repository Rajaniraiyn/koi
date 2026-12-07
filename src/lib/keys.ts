// The app's keystrokes (`mod` is Cmd on Apple systems, Ctrl elsewhere). Browsers
// keep many Mod chords for themselves, so on the web they are Alt's instead.
import { cleanup, type KeyBindingOptions, keymap, signal } from "nsh";
import { browserChords } from "./traits";

export const keys = {
  newSession: browserChords ? "alt+n" : "mod+n",
  newScratch: browserChords ? "alt+shift+n" : "mod+alt+n",
  addWorkspace: browserChords ? "alt+o" : "mod+o",
  previous: browserChords ? "alt+shift+[" : "mod+shift+[",
  next: browserChords ? "alt+shift+]" : "mod+shift+]",
  sidebar: browserChords ? "alt+b" : "mod+b",
  settings: browserChords ? "alt+," : "mod+,",
  palette: "mod+k",
  commands: browserChords ? "alt+shift+p" : "mod+shift+p",
  stop: "mod+.",
  model: "mod+shift+m",
  panel: "mod+alt+b",
  /** VS Code's Split Editor. */
  split: browserChords ? "alt+\\" : "mod+\\",
  terminal: "mod+`",
  bottom: browserChords ? "alt+j" : "mod+j",
  changes: browserChords ? "alt+shift+d" : "mod+d",
  steps: browserChords ? "alt+shift+e" : "mod+alt+e",
};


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
