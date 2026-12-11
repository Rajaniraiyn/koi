// Scroll state of a conversation. The conversation is one shell and its list is made again for each session it shows, so a
// session reopens where it was left (its anchor, in `lib/view-state.ts`), in every room: where a thread was being read is
// the reader's, not the window's (a phone turned on its side reads on where it was).
// `reading` is the first row on screen, or the last turn at the end: the list reports which rows show as that changes
// (`onViewable`), and the place it reopens at is measured once a scroll comes to rest and as the list goes.
import { cleanup, computed, effect, type ListRef, reduceMotion, signal, untracked, type ViewToken } from "nsh";
import { hovering } from "../lib/input";
import { cells } from "../lib/traits";
import { promptTracker } from "../theme/preferences";
import { type Anchor, type SessionView, sessionViews } from "../lib/view-state";

/** Pixels from the end within which the list keeps following a growing reply. */
export const follow = 48;
/** Screens from the end, and turns from the one being read, within which a jump glides; farther it lands at once, as a
 * long animated scroll through rows not yet measured is slow to watch and lands short. */
const nearScreens = 2;
const nearTurns = 3;

/** Ms a scroll rests before the place it left is measured, to reopen at. */
const rest = 150;
/**
 * The prompt tracker's form for the input in use (Settings → Conversation turns it off): a rail of ticks where a pointer
 * has been seen hovering (a tick is too small for a finger, and hovers to preview), the scrubber under a finger or a pen
 * that has not hovered, none in a terminal's cells.
 */
export const tracker = (): "ticks" | "scrubber" | undefined => (cells || !promptTracker() ? undefined : hovering() ? "ticks" : "scrubber");

export function conversationPosition(options: {
  /** Names the session shown (tracked). */
  key: () => string;
  /** Every turn of it, oldest first (tracked). */
  turns: () => readonly string[];
  /** The turns the list holds now: all of them, or fewer while the first commit after a switch is settling (tracked). */
  rows: () => readonly string[];
  /** Takes the session's places in the store as they are now, and gives the place of a turn `row` in them where it is known:
   * kept with the anchor, to read the pages back to it. Taken when the measure is asked, as its answer comes after a switch
   * may have given the conversation another session's messages. */
  ordinals?: () => (row: string) => number | undefined;
}) {
  let list: ListRef | undefined;
  /** The list made last, which a list going cannot let go of the state of. */
  let current: object | undefined;
  /** The view of the session the list was made for: where it is left goes there, whatever shows by then. */
  let view: SessionView | undefined;
  const away = signal(false);
  // Within `follow` of the end: the list follows a growing reply.
  const following = signal(true);
  // The first and last turns on screen, by key: the rows the list holds change as the first commit settles, the keys do not.
  const firstKey = signal<string>();
  const lastKey = signal<string>();
  const indexOf = (key: string | undefined, fallback: number) => {
    const at = key === undefined ? -1 : options.turns().indexOf(key);
    return at < 0 ? fallback : at;
  };
  const reading = computed(() => {
    const end = options.turns().length - 1;
    return following() ? end : indexOf(firstKey(), end);
  });
  // The first and last rows on screen: the tracker marks the prompts between them.
  const viewing = computed(() => ({ first: indexOf(firstKey(), reading()), last: indexOf(lastKey(), reading()) }), { equals: (a, b) => a.first === b.first && a.last === b.last });
  const animated = () => !reduceMotion();
  // Where the last scroll left the list: how far its end is, in screens.
  let screensFromEnd = 0;
  const toEnd = () => {
    list?.scrollToEnd({ animated: animated() && screensFromEnd <= nearScreens });
  };
  /** The place a list is made at: its row in `rows`, if the view's anchor is there. */
  const resumeAt = (anchor: Anchor | undefined) => {
    if (typeof anchor !== "object") return;
    const index = untracked(options.rows).indexOf(anchor.row);
    if (index >= 0) return { index, offset: anchor.offset };
  };
  /** An anchor whose row was not held when the list was made (a chat read again): the list goes there once it is. */
  let owed: { anchor: Extract<Anchor, object>; view: SessionView } | undefined;
  const keepOwed = () => {
    if (!owed || !list || owed.view !== view) return;
    const { anchor } = owed;
    const at = untracked(options.rows).indexOf(anchor.row);
    if (at < 0) return;
    owed = undefined;
    list.scrollToIndex({ index: at, viewOffset: -anchor.offset, animated: false });
  };
  effect(() => {
    void options.rows();
    untracked(keepOwed);
  });
  /**
   * How many turns there were when a prompt was sent whose turn is not in yet. Its turn comes later than the scroll
   * to the end that sending starts (a mirror's a round trip later), maybe while that scroll still runs, short of the
   * end the list follows from; so the list goes to the end again once it is in.
   */
  let awaited: { key: string; count: number } | undefined;
  effect(() => {
    const key = options.key();
    const count = options.turns().length;
    if (awaited === undefined || awaited.key !== key || count <= awaited.count) return;
    awaited = undefined;
    untracked(toEnd);
  });
  // The place it reopens at: measured once a scroll rests, the latest scroll's only.
  let resting: ReturnType<typeof setTimeout> | undefined;
  /** The measure the rest is waiting to take, which a list going takes at once. */
  let due: (() => void) | undefined;
  /** The latest measure asked for each view: an older one that answers late is dropped. */
  const measuring = new WeakMap<SessionView, number>();
  cleanup(() => clearTimeout(resting));
  /** Measures where the list is and keeps it as the anchor of `of`; the rows are those the list holds as it is asked. */
  const measure = (of: SessionView, rows: readonly string[], ordinalOf: ((row: string) => number | undefined) | undefined) => {
    const asked = (measuring.get(of) ?? 0) + 1;
    measuring.set(of, asked);
    void list?.measureScrollPosition().then((position) => {
      if (!position || asked !== measuring.get(of)) return;
      const row = rows[position.index];
      if (row !== undefined) of.anchor = { row, offset: position.offset, ordinal: ordinalOf?.(row) };
    }, () => {});
  };
  const flush = () => {
    clearTimeout(resting);
    const take = due;
    due = undefined;
    take?.();
  };
  const keepPlace = (atEnd: boolean) => {
    clearTimeout(resting);
    if (!view) return;
    const of = view;
    measuring.set(of, (measuring.get(of) ?? 0) + 1);
    if (atEnd) return void (of.anchor = "end");
    const rows = untracked(options.rows);
    // Taken now, while this session is the one shown: the measure is taken after a switch as well.
    const ordinalOf = untracked(() => options.ordinals?.());
    resting = setTimeout(() => ((due = undefined), measure(of, rows, ordinalOf)), rest);
    due = () => measure(of, rows, ordinalOf);
  };
  return {
    away,
    following,
    reading: () => reading(),
    /** The first and last turn on screen. */
    viewing: () => viewing(),
    /**
     * A list is made for the session shown: its state starts over, and where the reader left this session (its anchor, if the
     * row is held) is where the list opens. 
     */
    start() {
      // The list before it keeps the place it was at now, not after a rest.
      flush();
      const mine = {};
      current = mine;
      const key = untracked(options.key);
      view = sessionViews.of(key);
      const resume = resumeAt(view.anchor);
      const anchor = view.anchor;
      owed = typeof anchor === "object" && !resume ? { anchor, view } : undefined;
      const row = typeof anchor === "object" ? anchor.row : undefined;
      following.set(typeof anchor !== "object");
      away.set(false);
      firstKey.set(row);
      lastKey.set(row);
      screensFromEnd = 0;
      awaited = undefined;
      return {
        resume,
        /** The list goes (another session shows, or this one has no turns): the place it was at is kept now, not after a rest. A list
         * already made for the next session is left alone, whichever order the two are made and let go in. */
        end() {
          if (current !== mine) return;
          current = undefined;
          flush();
          list = undefined;
          view = undefined;
          owed = undefined;
        },
      };
    },
    ref(node: ListRef, resume: { index: number; offset: number } | undefined) {
      list = node;
      if (resume) node.scrollToIndex({ index: resume.index, viewOffset: -resume.offset, animated: false });
      keepOwed();
    },
    onScroll({ offset, contentSize, size }: { offset: { y: number }; contentSize: { height: number }; size: { height: number } }) {
      const fromEnd = contentSize.height - offset.y - size.height;
      screensFromEnd = size.height > 0 ? fromEnd / size.height : 0;
      away.set(fromEnd > size.height);
      following.set(fromEnd <= follow);
      keepPlace(fromEnd <= follow);
    },
    /** The list's `onViewableItemsChange`: the first row that shows is the one being read. */
    onViewable({ viewableItems }: { viewableItems: ViewToken<unknown>[] }) {
      if (!viewableItems.length) return;
      const rows = untracked(options.rows);
      const indexes = viewableItems.map((token) => token.index);
      const first = rows[Math.min(...indexes)];
      const last = rows[Math.max(...indexes)];
      if (first === undefined || last === undefined) return;
      firstKey.set(first);
      lastKey.set(last);
    },
    toEnd,
    /** Goes to the end, and to the new turn once it is in; `sent` is whether the prompt went, else none is awaited. */
    async toNewTurn(sent: Promise<boolean>) {
      const mine = { key: untracked(options.key), count: untracked(options.turns).length };
      awaited = mine;
      toEnd();
      const went = await sent;
      if (!went && awaited === mine) awaited = undefined;
      return went;
    },
    /** Goes to turn `index` of the session's turns: gliding when it is near and `glide` (a press), at once for a step (a key, a wheel notch). */
    jump(index: number, glide: boolean) {
      const at = untracked(options.rows).indexOf(untracked(options.turns)[index]);
      if (at >= 0) list?.scrollToIndex({ index: at, animated: glide && animated() && Math.abs(index - untracked(reading)) <= nearTurns });
    },
    /** Puts the top of the turn `key` in view at once, as its steps close under the reader. */
    reveal(key: string) {
      const at = untracked(options.rows).indexOf(key);
      if (at >= 0) list?.scrollToIndex({ index: at, animated: false });
    },
  };
}
