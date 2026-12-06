// Scroll state of a conversation. A roomy window reopens a session where it was left; a stacked one opens at the end.
// `reading` is the first row on screen, or the last turn at the end.
import { effect, type ListRef, reduceMotion, signal, untracked } from "nsh";
import { hover } from "../lib/input";
import { stacked } from "../ui/space";

/** Pixels from the end within which the list keeps following a growing reply. */
export const follow = 48;

type Place = { index: number; offset: number } | "end";
const places = new Map<string, Place>();
/** A stacked window opens a session at its end; a roomy one where it was left. */
const keepsPlace = () => !stacked();
/** The turn rail's ticks are too small for a finger: where a pointer hovers only. */
export const railed = hover;

export function conversationPosition(options: { key: string; turns: () => number }) {
  let list: ListRef | undefined;
  const away = signal(false);
  const left = keepsPlace() ? places.get(options.key) : undefined;
  const resume = () => (typeof left === "object" && left.index < options.turns() ? left : undefined);
  const reading = signal(untracked(() => resume()?.index ?? options.turns() - 1));
  const animated = () => !reduceMotion();
  const toEnd = () => list?.scrollToEnd({ animated: animated() });
  /**
   * How many turns there were when a prompt was sent whose turn is not in yet. Its turn comes later than the scroll
   * to the end that sending starts (a mirror's a round trip later), maybe while that scroll still runs, short of the
   * end the list follows from; so the list goes to the end again once it is in.
   */
  let awaited: number | undefined;
  effect(() => {
    const count = options.turns();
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
      reading.set(atEnd ? untracked(options.turns) - 1 : position.index);
      if (keeps && !atEnd) places.set(options.key, position);
    });
  };
  return {
    away,
    reading,
    resume,
    ref(node: ListRef) {
      list = node;
      const at = resume();
      if (at) node.scrollToIndex({ index: at.index, viewOffset: -at.offset, animated: false });
    },
    onScroll({ offset, contentSize, size }: { offset: { y: number }; contentSize: { height: number }; size: { height: number } }) {
      const fromEnd = contentSize.height - offset.y - size.height;
      away.set(fromEnd > size.height);
      measure(fromEnd <= follow);
    },
    toEnd,
    /** Goes to the end, and to the new turn once it is in; `sent` is whether the prompt went, else none is awaited. */
    async toNewTurn(sent: Promise<boolean>) {
      const before = (awaited = untracked(options.turns));
      toEnd();
      const went = await sent;
      if (!went && awaited === before) awaited = undefined;
      return went;
    },
    jump: (index: number) => list?.scrollToIndex({ index, animated: animated() }),
    /** Puts turn `index`'s top in view at once, as its steps close under the reader. */
    reveal: (index: number) => list?.scrollToIndex({ index, animated: false }),
  };
}
