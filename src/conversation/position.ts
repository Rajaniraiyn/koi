// Scroll state of a conversation. A roomy window reopens a session where it was left; a stacked one opens at the end.
// `reading` is the first row on screen, or the last turn at the end.
import { effect, type ListRef, reduceMotion, signal, untracked } from "nsh";
import { hover } from "../lib/input";
import { stacked } from "../ui/space";

/** Pixels from the end within which the list keeps following a growing reply. */
export const follow = 48;
/** Screens from the end, and turns from the one being read, within which a jump glides; farther it lands at once, as a
 * long animated scroll through rows not yet measured is slow to watch and lands short. */
const nearScreens = 2;
const nearTurns = 3;

type Place = { row: string; offset: number } | "end";
const places = new Map<string, Place>();
/** A stacked window opens a session at its end; a roomy one where it was left. */
const keepsPlace = () => !stacked();
/** The turn rail's ticks are too small for a finger: where a pointer hovers only. */
export const railed = hover;

export function conversationPosition(options: {
  key: string;
  turns: () => readonly string[];
  /** Brings the list's data back to the conversation's end, where the stream is, when a window on it stopped short. */
  latest?: () => void;
}) {
  let list: ListRef | undefined;
  const away = signal(false);
  // Within `follow` of the end: the list follows a growing reply.
  const following = signal(true);
  const left = keepsPlace() ? places.get(options.key) : undefined;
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
    options.latest?.();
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
  let measuring = 0;
  const measure = (atEnd: boolean) => {
    const keeps = keepsPlace();
    if (!keeps && !railed()) return;
    const asked = ++measuring;
    if (atEnd && keeps) places.set(options.key, "end");
    void list?.measureScrollPosition().then((position) => {
      if (!position || asked !== measuring) return;
      const turns = untracked(options.turns);
      const row = turns[position.index];
      reading.set(atEnd ? turns.length - 1 : position.index);
      if (keeps && !atEnd && row !== undefined) places.set(options.key, { row, offset: position.offset });
    });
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
      measure(fromEnd <= follow);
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
