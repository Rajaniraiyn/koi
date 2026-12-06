// The app's keystrokes (`mod` is Cmd on Apple systems, Ctrl elsewhere). In a
// browser, which keeps Mod+N for a window, Mod+Shift+P for a private one, Mod+B
// for bookmarks, Mod+Shift+[ and ] for tabs, Mod+, for its settings, Mod+O to
// open a file, Mod+J for downloads and Mod+D for a bookmark, they are Alt's
// instead. The commands (`commands.ts`), tooltips and Settings › Keyboard all
// read them from here, so what is shown is what is bound.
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
  // T3 Code's: its right panel, its terminal drawer and its diff.
  panel: "mod+alt+b",
  terminal: web ? "alt+j" : "mod+j",
  changes: web ? "alt+shift+d" : "mod+d",
};
