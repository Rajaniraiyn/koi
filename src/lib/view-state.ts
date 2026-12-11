// What a session's conversation remembers of how it was looked at while another session shows: where the reader was
// (the first row on screen and how far into it), what they opened, and where the caret was in the composer. A conversation is one mounted shell whose session
// is data (docs/architecture/rendering.md, stage 4), so this is all of a session's view that outlives its being shown: a
// few numbers and keys, never a node. In memory only, as the panels' views are (`panels/view.ts`): a view's convenience,
// not the user's data. At most `viewLimit` sessions are kept, the least recently used going first.

/** Where a session was left: the key of the first turn on screen and the points it is scrolled into, or at the end (following).
 * `ordinal` is that turn's place in the store, where the store knows it: a chat read again holds only its recent pages, and an
 * anchor older than them is read back to by it (`conversation/position.ts`). */
export type Anchor = { row: string; offset: number; ordinal?: number } | "end";

/** Where the composer's caret and selection were in a session's draft (where it started and where it was extended to): positions in the editor's own units, valid for `text`
 * (a draft that changed meanwhile, sent or recalled, places the caret at its end instead). The undo history is not here: nsh
 * cannot export or import it, so each session's editor is made again with the session and starts a history of its own, and
 * no undo reaches another session's text (`composer/editor.tsx`). */
export type EditorView = { text: string; anchor: number; head: number };

/** One session's view as data. */
export type SessionView = {
  /** None: never scrolled, which opens at the end. */
  anchor?: Anchor;
  /** What was explicitly opened or closed, by row id: a turn's steps (a tool group's key), a call's detail. Without a choice the row's default holds. */
  opened: Map<string, boolean>;
  /** None: no caret was kept; the editor opens with it at the end of the draft. */
  editor?: EditorView;
};

/** How many sessions' views are kept. */
export const viewLimit = 256;

export function createSessionViews(limit: number) {
  // A Map is in insertion order: reading an entry moves it to the end, so the first is the least recent.
  const kept = new Map<string, SessionView>();
  return {
    /** The number of sessions kept. */
    get size() {
      return kept.size;
    },
    /** `key`'s view, made empty if it has none; it counts as used now. */
    of(key: string): SessionView {
      const found = kept.get(key) ?? { opened: new Map() };
      kept.delete(key);
      kept.set(key, found);
      for (const oldest of kept.keys()) {
        if (kept.size <= limit) break;
        kept.delete(oldest);
      }
      return found;
    },
    /** `key`'s view if it has one, without making or touching it. */
    peek: (key: string) => kept.get(key),
  };
}

/** The sessions' views of this run, by machine and session (`${host.id}\n${session}`). */
export const sessionViews = createSessionViews(viewLimit);
