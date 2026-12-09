// The app's keymap: Koi's named actions and the keystroke each has by default, loaded into NSH's keymap, then the
// user's keymap file over them. The code that does the work handles the action (`onAction`), never the key, so the
// file rebinds and unbinds any of them, and the menu bar, the palette, hints and Settings › Keyboard show the keys
// the table resolves to (`keyOf`). `mod` is Cmd on Apple systems and Ctrl elsewhere; browsers keep many Mod chords
// for themselves, so on the web those are Alt's instead.
//
// NSH fires root bindings only for now (elements do not carry key contexts yet), so every action here is the root's,
// and keys that belong to one control (a list's, a dialog's) stay `keymap.bind` where that control is.
import { exists, readFile, writeFile } from "fs/promises";
import { cleanup, computed, keymap, platform, signal, untracked, type KeymapSection } from "nsh";
import { z } from "zod";
import { messageOf } from "./errors";
import { browserChords } from "./traits";

const pick = (native: string, browser = native) => (browserChords ? browser : native);

const defaults = {
  "koi::Settings": pick("mod+,", "alt+,"),
  "koi::NewSession": pick("mod+n", "alt+n"),
  "koi::NewScratch": pick("mod+alt+n", "alt+shift+n"),
  "koi::AddWorkspace": pick("mod+o", "alt+o"),
  "koi::Palette": "mod+k",
  /** NSH's own action for a command palette (Mod+Shift+P by default): Koi's opens on the commands alone. */
  "command::Toggle": pick("mod+shift+p", "alt+shift+p"),
  "koi::ToggleSidebar": pick("mod+b", "alt+b"),
  "koi::PreviousSession": pick("mod+shift+[", "alt+shift+["),
  "koi::NextSession": pick("mod+shift+]", "alt+shift+]"),
  /** VS Code's Toggle Secondary Side Bar. */
  "koi::ToggleSidePanels": "mod+alt+b",
  /** VS Code's Split Editor. */
  "koi::SplitRight": pick("mod+\\", "alt+\\"),
  "koi::ToggleTerminal": "mod+`",
  "koi::ToggleBottomPanel": pick("mod+j", "alt+j"),
  "koi::ShowChanges": pick("mod+d", "alt+shift+d"),
  "koi::ToggleSteps": pick("mod+alt+e", "alt+shift+e"),
  "koi::Stop": "mod+.",
  "koi::ChooseModel": "mod+shift+m",
  /** Browsers keep Mod+L for the address bar. */
  "koi::FocusComposer": pick("mod+l", "alt+l"),
  "koi::PreviousMessage": "mod+alt+up",
  "koi::NextMessage": "mod+alt+down",
};

export type Action = keyof typeof defaults;

type Binding = { keystroke: string; action: string | null };

/** The root's bindings, oldest first: Koi's defaults, then the user's keymap file. */
const bindings = signal<Binding[]>(Object.entries(defaults).map(([action, keystroke]) => ({ keystroke, action })));
keymap.load([{ bindings: Object.fromEntries(Object.entries(defaults).map(([action, keystroke]) => [keystroke, action])) }]);

/** Each keystroke's binding now, by its label (`mod+k` and `Mod+K` are one key): the last bound wins, `null` unbinds. */
const resolved = computed(() => {
  const byKey = new Map<string, Binding>();
  for (const binding of bindings()) {
    const key = keymap.label(binding.keystroke);
    byKey.delete(key);
    byKey.set(key, binding);
  }
  return [...byKey.values()].reverse();
});

/** The keystrokes that run `action` now, the latest bound first. */
export const keysOf = (action: Action) => resolved().flatMap((binding) => (binding.action === action ? [binding.keystroke] : []));
/** The keystroke a menu, a hint or a palette row shows for `action`, if any runs it. */
export const keyOf = (action: Action): string | undefined => keysOf(action)[0];
/** `keyOf(action)` as this system writes it (`⌘K`, `Ctrl+K`). */
export const labelOf = (action: Action) => {
  const key = keyOf(action);
  return key && keymap.label(key);
};

type Handler = { action: Action; run: () => void };
/** The actions handled now, oldest first. */
const handlers = signal<Handler[]>([]);

/**
 * Runs `run` when a key runs `action`, until the caller's owner goes. `menu`: macOS's menu bar runs it with its item's
 * key (and flashes the menu), so the keymap leaves the key to it and binds it over the composer alone, whose rich
 * editor keeps keys from the menu bar.
 */
export function onAction(action: Action, run: () => void, options?: { menu?: boolean }) {
  const handler = { action, run };
  handlers.update((all) => [...all, handler]);
  const off = options?.menu ? undefined : keymap.onAction(action, () => run());
  cleanup(() => {
    handlers.update((all) => all.filter((each) => each !== handler));
    off?.();
  });
}

/** The keys over the focused composer, each with the action it runs: every handled action's. A handler that comes or goes
 * for an action already handled leaves the set as it was. */
const composerChords = computed(
  () => {
    const handled = new Set(handlers().map((handler) => handler.action));
    return [...handled].flatMap((action) => keysOf(action).map((keystroke) => ({ keystroke, action })));
  },
  { equals: (was, now) => was.length === now.length && was.every((chord, n) => chord.keystroke === now[n].keystroke && chord.action === now[n].action) },
);

/**
 * Binds the handled actions' keys over the focused composer, as its rich editor keeps them otherwise; returns the
 * unbinding. One change of the keymap for the whole set, made again only when the set changes: each change rebuilds
 * the platform's shortcuts whole (GTK's controller of some 300): a key at a time, unbound and bound again as the focus
 * and the composer's controls came and went, put 60 rebuilds in one frame and held the sidebar's slide nine frames. A
 * key runs its action's newest handler, read as it is pressed.
 */
export function overComposer() {
  const run = (action: Action) => () => untracked(handlers).findLast((handler) => handler.action === action)?.run();
  return keymap.bind(Object.fromEntries(composerChords().map((chord) => [chord.keystroke, run(chord.action)])), { when: "always", overFocused: true });
}

/** The user's keymap file, on the desktops (where the user edits files): NSH's table,
 * `[{ "bindings": { "mod+p": "command::Toggle", "mod+b": null } }]`. Sections with a `context` rebind the built-in
 * components' keys. Read as the app opens. */
export const keymapFile = platform.desktop && process.dataDir ? `${process.dataDir}/keymap.json` : undefined;

const action = z.union([z.string(), z.tuple([z.string(), z.unknown()]), z.null()]);
const table = z.array(z.object({ context: z.string().optional(), bindings: z.record(z.string(), action) }));

/** Why the keymap file was not used, if it was not. */
export const keymapError = signal<string>();

/** Loads a keymap table (JSON text, as the file holds it) over the keys bound so far; throws, keeping none of it, when
 * any of it is wrong. */
export function loadKeymap(text: string) {
  const sections: KeymapSection[] = table.parse(JSON.parse(text));
  // NSH checks the whole table (keystrokes, action names, contexts) before it keeps any of it.
  keymap.load(sections);
  const root = sections.filter((section) => section.context === undefined);
  bindings.update((all) => [...all, ...root.flatMap((section) => Object.entries(section.bindings).map(([keystroke, bound]) => ({ keystroke, action: Array.isArray(bound) ? bound[0] : bound })))]);
}

async function loadKeymapFile(path: string) {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined) return;
  try {
    loadKeymap(text);
  } catch (error) {
    keymapError.set(messageOf(error));
  }
}

if (keymapFile) void loadKeymapFile(keymapFile);

/** The keymap file, made with an empty table first if there is none, to edit. */
export async function keymapFileToEdit(path: string) {
  if (!(await exists(path))) await writeFile(path, '[\n  { "bindings": {} }\n]\n');
  return path;
}
