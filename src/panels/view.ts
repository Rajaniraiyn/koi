// What a panel remembers of how it was looked at (its scroll, selection, open folders, the diff's collapsed files) while
// it is not mounted: a panel that is not in front is data, not a view, and is made again from this when it shows (docs/
// architecture/rendering.md, 5.5). In memory only: it is a view's convenience, not the user's data, so a launch starts
// with none and nothing here is written to Storage. At most `viewLimit` entries are kept, the least recently used going
// first, so a long day of opening and closing panels holds a few hundred small records.
import type { DiffLineRange, EditorSelection } from "nsh/base";
import type { Point } from "nsh";

/** What each kind keeps. Every field is optional: a panel that never scrolled has nothing to restore. */
export type Views = {
  /** An editor's scroll and selections, and a Markdown file's Source or Preview. */
  file: { scroll: Point; selections: EditorSelection[]; source: boolean };
  /** The diff's rows' scroll, the file chosen in the list, the lines selected, the files collapsed, the options and the sizes the list was dragged to. */
  changes: {
    scroll: number;
    selected: string;
    lines: DiffLineRange | null;
    collapsed: string[];
    ignoreWhitespace: boolean;
    layout: "unified" | "split";
    sizes: { wide?: number; narrow?: number };
  };
  /** The tree's open folders and selected row, and the filter typed. */
  files: { expanded: string[]; selected: string | null; query: string };
  /** The page's scroll; its address is kept apart (`pages`, in `browser.tsx`), as it outlives a launch. */
  browser: { scroll: number };
};

/** How many panels' views are kept. */
export const viewLimit = 256;

/** A panel's memory: read once as it mounts, written as it changes. */
export type Memory<K extends keyof Views> = {
  get(): Partial<Views[K]>;
  set(patch: Partial<Views[K]>): void;
};

export function createViews(limit: number) {
  // A Map is in insertion order: reading or writing an entry moves it to the end, so the first is the least recent.
  const kept = new Map<string, Partial<Views[keyof Views]>>();
  return {
    /** The number of entries kept. */
    get size() {
      return kept.size;
    },
    /** `key`'s entry, for `kind`; an empty one when it has none. */
    of<K extends keyof Views>(kind: K, key: string | undefined): Memory<K> {
      const at = key === undefined ? undefined : `${kind}\n${key}`;
      return {
        get: () => {
          const entry = at === undefined ? undefined : kept.get(at);
          if (at !== undefined && entry) (kept.delete(at), kept.set(at, entry));
          // The entry is kept under its kind (`at`), so it holds what that kind keeps.
          return (entry ?? {}) as Partial<Views[K]>;
        },
        set: (patch) => {
          if (at === undefined) return;
          const entry = { ...kept.get(at), ...patch };
          kept.delete(at);
          kept.set(at, entry);
          for (const old of kept.keys()) {
            if (kept.size <= limit) break;
            kept.delete(old);
          }
        },
      };
    },
  };
}

/** The views of this run's panels, by panel key. */
export const panelView = createViews(viewLimit);
