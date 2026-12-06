// The app's keystrokes (`mod` is Cmd on Apple systems, Ctrl elsewhere). Browsers
// keep many Mod chords for themselves, so on the web they are Alt's instead.
import { browserChords } from "../lib/traits";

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
  terminal: "mod+`",
  bottom: browserChords ? "alt+j" : "mod+j",
  changes: browserChords ? "alt+shift+d" : "mod+d",
  steps: browserChords ? "alt+shift+e" : "mod+alt+e",
};
