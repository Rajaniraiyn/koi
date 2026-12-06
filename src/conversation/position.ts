// Scroll state of a conversation. Desktops and web reopen a session where it was left; phones open at the end.
// `reading` is the first row on screen, or the last turn at the end.
import { type ListRef, reduceMotion, signal, untracked } from "nsh";
import { phone, terminal, touch } from "../lib/platform";

/** Pixels from the end within which the list keeps following a growing reply. */
export const follow = 48;

type Place = { index: number; offset: number } | "end";
const places = new Map<string, Place>();
const keepsPlace = !phone;
/** The turn rail's ticks are too small for a finger: pointer devices only. */
export const railed = !touch && !terminal;

export function conversationPosition(options: { key: string; turns: () => number }) {
  let list: ListRef | undefined;
  const away = signal(false);
  const left = keepsPlace ? places.get(options.key) : undefined;
  const resume = () => (typeof left === "object" && left.index < options.turns() ? left : undefined);
  const reading = signal(untracked(() => resume()?.index ?? options.turns() - 1));
  const animated = () => !reduceMotion();
  let measuring = 0;
  const measure = (atEnd: boolean) => {
    if (!keepsPlace && !railed) return;
    const asked = ++measuring;
    if (atEnd && keepsPlace) places.set(options.key, "end");
    void list?.measureScrollPosition().then((position) => {
      if (!position || asked !== measuring) return;
      reading.set(atEnd ? untracked(options.turns) - 1 : position.index);
      if (keepsPlace && !atEnd) places.set(options.key, position);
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
    toEnd: () => list?.scrollToEnd({ animated: animated() }),
    jump: (index: number) => list?.scrollToIndex({ index, animated: animated() }),
  };
}
