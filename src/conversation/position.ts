// Scroll state of a conversation. A session reopens where it was left, in every room: where a thread was being read is
// the reader's, not the window's (a phone turned on its side reads on where it was).
// `reading` is the first row on screen, or the last turn at the end: the list reports which rows show as that changes
// (`onViewable`), and the place it reopens at is measured once a scroll comes to rest.
import { cleanup, effect, type ListRef, reduceMotion, signal, untracked, type ViewToken } from "nsh";
import { hovering } from "../lib/input";
import { recent } from "./recent";

/** Pixels from the end within which the list keeps following a growing reply. */
export const follow = 48;
/** Screens from the end, and turns from the one being read, within which a jump glides; farther it lands at once, as a
 * long animated scroll through rows not yet measured is slow to watch and lands short. */
const nearScreens = 2;
const nearTurns = 3;

type Place = { row: string; offset: number } | "end";
/** Where each recent session was left. */
const places = recent<string, Place>(64);
/** Ms a scroll rests before the place it left is measured, to reopen at. */
const rest = 150;
/** The turn rail's ticks are too small for a finger: where a pointer has been seen hovering only. */
export const railed = hovering;

export function conversationPosition(options: {
  key: string;
  turns: () => readonly string[];
}) {
  let list: ListRef | undefined;
  const away = signal(false);
  // Within `follow` of the end: the list follows a growing reply.
  const following = signal(true);
  const left = places.get(options.key);
  const resume = () => {
    if (typeof left !== "object") return;
    const index = options.turns().indexOf(left.row);
    if (index >= 0) return { index, offset: left.offset };
  };
  const reading = signal(untracked(() => resume()?.index ?? options.turns().length - 1));
  const animated = () => !reduceMotion();
  // Where the last scroll left the list: how far its end is, in screens.
  let screensFromEnd = 0;
  const toEnd = () => {
    list?.scrollToEnd({ animated: animated() && screensFromEnd <= nearScreens });
  };
  /**
   * How many turns there were when a prompt was sent whose turn is not in yet. Its turn comes later than the scroll
   * to the end that sending starts (a mirror's a round trip later), maybe while that scroll still runs, short of the
   * end the list follows from; so the list goes to the end again once it is in.
   */
  let awaited: number | undefined;
  effect(() => {
    const count = options.turns().length;
    if (awaited === undefined || count <= awaited) return;
    awaited = undefined;
    untracked(toEnd);
  });
  /** The first row on screen, as the list last reported it. */
  let first = untracked(reading);
  const settleReading = () => reading.set(following() ? untracked(options.turns).length - 1 : first);
  // The place it reopens at: measured once a scroll rests, the latest scroll's only.
  let resting: ReturnType<typeof setTimeout> | undefined;
  let measuring = 0;
  cleanup(() => clearTimeout(resting));
  const keepPlace = (atEnd: boolean) => {
    clearTimeout(resting);
    const asked = ++measuring;
    if (atEnd) return void places.set(options.key, "end");
    resting = setTimeout(() => void list?.measureScrollPosition().then((position) => {
      if (!position || asked !== measuring) return;
      const row = untracked(options.turns)[position.index];
      if (row !== undefined) places.set(options.key, { row, offset: position.offset });
    }), rest);
  };
  return {
    away,
    following,
    reading,
    resume,
    ref(node: ListRef) {
      list = node;
      const at = resume();
      if (at) node.scrollToIndex({ index: at.index, viewOffset: -at.offset, animated: false });
    },
    onScroll({ offset, contentSize, size }: { offset: { y: number }; contentSize: { height: number }; size: { height: number } }) {
      const fromEnd = contentSize.height - offset.y - size.height;
      screensFromEnd = size.height > 0 ? fromEnd / size.height : 0;
      away.set(fromEnd > size.height);
      following.set(fromEnd <= follow);
      settleReading();
      keepPlace(fromEnd <= follow);
    },
    /** The list's `onViewableItemsChange`: the first row that shows is the one being read. */
    onViewable({ viewableItems }: { viewableItems: ViewToken<unknown>[] }) {
      if (!viewableItems.length) return;
      first = Math.min(...viewableItems.map((token) => token.index));
      settleReading();
    },
    toEnd,
    /** Goes to the end, and to the new turn once it is in; `sent` is whether the prompt went, else none is awaited. */
    async toNewTurn(sent: Promise<boolean>) {
      const before = (awaited = untracked(options.turns).length);
      toEnd();
      const went = await sent;
      if (!went && awaited === before) awaited = undefined;
      return went;
    },
    /** Goes to turn `index`: gliding when it is near and `glide` (a press), at once for a step (a key, a wheel notch). */
    jump: (index: number, glide: boolean) => list?.scrollToIndex({ index, animated: glide && animated() && Math.abs(index - reading()) <= nearTurns }),
    /** Puts turn `index`'s top in view at once, as its steps close under the reader. */
    reveal: (index: number) => list?.scrollToIndex({ index, animated: false }),
  };
}
