// The app's keystrokes (`mod` is Cmd on Apple systems, Ctrl elsewhere). Browsers
// keep many Mod chords for themselves, so on the web they are Alt's instead.
import { web } from "../lib/platform";

export const keys = {
  newSession: web ? "alt+n" : "mod+n",
  newScratch: web ? "alt+shift+n" : "mod+alt+n",
  addWorkspace: web ? "alt+o" : "mod+o",
  previous: web ? "alt+shift+[" : "mod+shift+[",
  next: web ? "alt+shift+]" : "mod+shift+]",
  sidebar: web ? "alt+b" : "mod+b",
  settings: web ? "alt+," : "mod+,",
  palette: "mod+k",
  commands: web ? "alt+shift+p" : "mod+shift+p",
  stop: "mod+.",
  model: "mod+shift+m",
  panel: "mod+alt+b",
  terminal: web ? "alt+j" : "mod+j",
  changes: web ? "alt+shift+d" : "mod+d",
};
