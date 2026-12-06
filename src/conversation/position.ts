// Where the reader is in a conversation. The list keeps to its end as a reply
// streams in, and sending scrolls there; scrolled up, it stays put. On desktops
// and the web each session opens where it was left (at its end, or at the turn
// being read, kept in memory by machine and session); phones open at the end, as
// chat apps do. `reading` is the turn being read: the first row on screen, or at
// the end the last turn, which the rail lights.
import { type ListRef, reduceMotion, signal, untracked } from "nsh";
import { phone, terminal, touch } from "../lib/platform";

/** Within this of the end the list keeps to it as the reply grows; further up it stays put. */
export const follow = 48;

/** Where each session's conversation was left: its end, or its first row on screen and how far into it. */
type Place = { index: number; offset: number } | "end";
const places = new Map<string, Place>();
/** Desktops and the web reopen a session where it was left; phones at its end. */
const keepsPlace = !phone;
/** The turn rail is for a pointer, its ticks too small for a finger: desktops and the web, not touch screens nor a terminal. */
export const railed = !touch && !terminal;

export function conversationPosition(options: { key: string; turns: () => number }) {
  let list: ListRef | undefined;
  /** Whether the list is more than a view from its end, which the pill then offers the way back to. */
  const away = signal(false);
  const left = keepsPlace ? places.get(options.key) : undefined;
  /** The turn the session was left at, if it still exists; else its end. */
  const resume = () => (typeof left === "object" && left.index < options.turns() ? left : undefined);
  const reading = signal(untracked(() => resume()?.index ?? options.turns() - 1));
  const animated = () => !reduceMotion();
  // The first row on screen, measured as the list scrolls.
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
    /** The list's ref: opens it where it was left. */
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
