// The window of a session's messages a conversation holds and draws: the part of a long transcript near where the
// reader is, never all of it.
//
// A transcript is as long as the session has gone, but a view needs the messages near the viewport. The chat holds the
// recent ones (`live`, the host's: the stream writes there) and the store has every other, in pages read by
// `history(before)`. The window is one run of neighbouring messages `[lo, hi)`, in places counted from the first live
// message (negative: older than the chat's): `older` holds those before the chat's, read from the store; the rest are
// slices of the chat's own. It moves by what the reader does and never grows past `keep` messages:
//
//   up      the reader neared the top: the page before the window is read (or, inside the chat, taken at once)
//   down    the reader neared the bottom of a window that stops short of the chat's end: the page after it
//   settle  the reader is at `focus`: whatever lies more than half of `keep` away, a page or more, is let go. A window
//           that lost its end stops short of the live end (`newer`), and what the stream writes then is not drawn
//   latest  back to the chat's end, every page let go
//   reveal  a message by its place in the store, read in when it is not in the window
//
// Cuts fall on the start of a turn, so a turn is never split. Reads belong to the window they started from: a result
// that comes after the window moved, the session changed or the view went is dropped. Places and not ids make a window
// survive the chat moving forward (a mirror's recent window advances as turns start): `advance` keeps what slid out.
import { cleanup, computed, effect, signal, untracked } from "nsh";
import type { AgentMessage } from "../host/messages";
import { messageOf } from "../lib/errors";
import { startsTurn } from "./turns";

/** The store's page: messages `history` gives at most. Reads after the first learn the real size. */
export const pageSize = 48;

/** The most messages a window holds once settled: six pages, as many as a reader scrolling through sees together. */
const keepDefault = 6 * pageSize;

type Page = { messages: AgentMessage[]; before?: number };

export type Source = {
  /** The chat's messages, in order (tracked). */
  live: () => readonly AgentMessage[];
  /** The place in the store of the chat's first message: where older messages end. None: nothing is older (tracked). */
  base: () => number | undefined;
  /** What reads the page of messages that ends before `before` (a place in the store); none: there is no store to read (tracked). */
  history: () => ((before: number) => Promise<Page>) | undefined;
  /** Whether a read can reach its machine now. */
  online?: () => boolean;
  /** Names the session: another one is another transcript, so the window starts over (tracked). */
  key: () => string;
};

type Window = {
  /** First place in the window, counted from the chat's first message (negative: before it). */
  lo: number;
  /** One past the last place; none: the chat's end, as the stream moves it. */
  hi?: number;
  /** The window's places before the chat's first message: `[lo, min(hi, 0))`, read from the store. */
  older: AgentMessage[];
};

const sameMessages = (a: readonly AgentMessage[], b: readonly AgentMessage[]) => a === b || (a.length === b.length && a.every((message, index) => message === b[index]));

/** The first index at or after `at` whose message starts a turn, else `at` (the window ends there, in a turn's middle, rather than lose a cut). */
function turnAtOrAfter(messages: readonly AgentMessage[], at: number) {
  for (let index = Math.max(0, at); index < messages.length; index++) if (startsTurn(messages[index])) return index;
  return at;
}

/** The last index at or before `at` whose message starts a turn, else `at`. */
function turnAtOrBefore(messages: readonly AgentMessage[], at: number) {
  for (let index = Math.min(at, messages.length - 1); index > 0; index--) if (startsTurn(messages[index])) return index;
  return at;
}

export function transcript(source: Source, options: { keep?: number } = {}) {
  const keep = options.keep ?? keepDefault;
  const base = () => source.base() ?? 0;
  const length = () => source.live().length;

  /** The window of a chat that just opened: its last `keep` messages, to its end. */
  const latestWindow = (): Window => {
    const live = untracked(source.live);
    return { lo: live.length > keep ? turnAtOrAfter(live, live.length - keep) : 0, older: [] };
  };
  const window = signal<Window>(untracked(latestWindow));
  const reading = signal<"older" | "newer">();
  const failure = signal<{ message: string; direction: "older" | "newer"; offline?: boolean }>();
  /** Counts the changes a read in flight must not outlive: another window, session or view. */
  let generation = 0;
  let disposed = false;
  let size = pageSize;
  cleanup(() => {
    disposed = true;
  });

  const restart = () => {
    generation++;
    reading.set(undefined);
    failure.set(undefined);
    window.set(latestWindow());
  };

  // A chat that moved forward (its window slid on) keeps what slid out in the window; another chat starts it over.
  let previous = { key: untracked(source.key), live: untracked(source.live) };
  effect(() => {
    const key = source.key();
    const live = source.live();
    const was = previous;
    previous = { key, live };
    untracked(() => {
      if (key !== was.key) return restart();
      // A chat that came in (it was read from the store) or went out starts the window over.
      if (!was.live.length || !live.length) return was.live.length === live.length ? undefined : restart();
      const slid = was.live.findIndex((message) => message.id === live[0].id);
      if (slid < 0) return restart();
      if (slid > 0) advance(was.live, slid);
    });
  });

  function advance(was: readonly AgentMessage[], slid: number) {
    const now = window();
    // Places count from the chat's first message: all move back by what slid out, which the window keeps if it reached it.
    const out = was.slice(Math.max(0, now.lo), Math.min(now.hi ?? Infinity, slid));
    window.set({ lo: now.lo - slid, hi: now.hi === undefined ? undefined : now.hi - slid, older: now.lo < slid ? [...now.older, ...out] : [] });
  }

  /** The window's messages, as the views draw them. */
  const messages = computed<readonly AgentMessage[]>(() => {
    const { lo, hi, older } = window();
    const live = source.live();
    const from = Math.max(lo, 0);
    const to = Math.min(hi ?? live.length, live.length);
    const own = from === 0 && to === live.length ? live : live.slice(from, Math.max(from, to));
    return older.length ? [...older, ...own] : own;
  }, { equals: sameMessages });

  /** Whether the window stops short of the chat's end: the stream is not drawn, and the reader may go on down. */
  const newer = computed(() => {
    const { hi } = window();
    return hi !== undefined && hi < length();
  });
  /** Whether more lies before the window: in the chat, or in the store. */
  const earlier = computed(() => {
    const { lo } = window();
    return lo > 0 || (!!source.history() && base() + lo > 0);
  });

  /** Runs one read of the store from the window now, if none runs; its result applies only to a window still the same. */
  async function read(direction: "older" | "newer", cursor: number, apply: (page: Page, now: Window) => Window | undefined) {
    const history = untracked(source.history);
    if (!history || untracked(reading) || disposed) return;
    const started = untracked(window);
    const mine = generation;
    failure.set(undefined);
    if (source.online && !source.online()) return failure.set({ message: "Offline", direction, offline: true });
    reading.set(direction);
    try {
      const page = await history(cursor);
      if (disposed || mine !== generation || untracked(window) !== started) return;
      size = Math.max(size, page.messages.length);
      const next = apply(page, started);
      if (next) window.set(next);
    } catch (error) {
      if (!disposed && mine === generation) failure.set({ message: messageOf(error), direction });
    } finally {
      if (!disposed && mine === generation) reading.set(undefined);
    }
  }

  /** The page before the window joins it (at once when it is inside the chat); the reader is then near the join. */
  async function up() {
    const now = untracked(window);
    if (untracked(reading)) return;
    if (now.lo > 0) {
      const lo = Math.max(0, now.lo - size);
      window.set({ ...now, lo: lo === 0 ? 0 : Math.min(now.lo, turnAtOrAfter(untracked(source.live), lo)) });
    } else {
      const cursor = untracked(base) + now.lo;
      if (cursor <= 0) return;
      await read("older", cursor, (page, was) => (page.messages.length ? { ...was, lo: was.lo - page.messages.length, older: [...page.messages, ...was.older] } : undefined));
    }
    const grown = now.lo - untracked(window).lo;
    if (grown > 0) settle(grown);
  }

  /** The page after the window joins it, until it reaches the chat's end; the reader is then near the join. */
  async function down() {
    const now = untracked(window);
    if (now.hi === undefined || untracked(reading)) return;
    const was = untracked(messages).length;
    if (now.hi >= 0) {
      const live = untracked(source.live);
      const target = now.hi + size;
      window.set({ ...now, hi: target >= live.length ? undefined : Math.max(turnAtOrBefore(live, target), now.hi + 1) });
    } else {
      const hi = now.hi;
      const end = Math.min(hi + size, 0);
      await read("newer", untracked(base) + end, (page, at) => {
        // The page ends at `end` and may reach back past the window's end: only what follows it is new.
        const fresh = page.messages.slice(Math.max(0, page.messages.length - (end - hi)));
        return fresh.length ? { ...at, hi: end, older: [...at.older, ...fresh] } : undefined;
      });
    }
    if (untracked(window) !== now) settle(was);
    // At the chat's own start the window goes on into it.
    if (untracked(window).hi === 0) void down();
  }

  /**
   * The reader is at `focus` (an index into `messages`): a window past `keep` plus a page lets go of what lies far
   * from it, at the end farther away, from a turn's start.
   */
  function settle(focus: number) {
    const now = untracked(window);
    const shown = untracked(messages);
    if (shown.length <= keep + size) return;
    const from = Math.min(Math.max(0, focus - Math.floor(keep / 2)), shown.length - keep);
    const a = from === 0 ? 0 : turnAtOrAfter(shown, from);
    const end = from + keep >= shown.length ? shown.length : turnAtOrBefore(shown, from + keep);
    if (a === 0 && end === shown.length) return;
    const lo = now.lo + a;
    const hi = end === shown.length ? now.hi : now.lo + end;
    const olderEnd = Math.min(hi ?? Infinity, 0);
    window.set({ lo, hi: hi !== undefined && hi >= untracked(length) ? undefined : hi, older: lo < 0 ? now.older.slice(lo - now.lo, olderEnd - now.lo) : [] });
  }

  /** Back to the chat's end; every older page is let go. */
  const latest = () => {
    const now = untracked(window);
    if (now.hi !== undefined || now.older.length || now.lo !== latestWindow().lo) restart();
  };

  /**
   * Brings the message at `place` in the store into the window, reading its page when it is not there: the window is
   * then the run around it alone (the reader goes on from it). Resolves with the message once it is in the window;
   * none when the store has no such message, or the window moved on before it came.
   */
  async function reveal(place: number): Promise<AgentMessage | undefined> {
    const at = place - untracked(base);
    const live = untracked(source.live);
    const now = untracked(window);
    const found = () => {
      const { lo, hi } = untracked(window);
      return at >= lo && at < (hi ?? untracked(length)) ? untracked(messages)[at - lo] : undefined;
    };
    if (at >= now.lo && at < (now.hi ?? live.length)) return found();
    // Reads under way belong to the window being left.
    generation++;
    reading.set(undefined);
    const half = Math.floor(size / 2);
    if (at >= 0) {
      if (at >= live.length) return undefined;
      const lo = turnAtOrBefore(live, Math.max(0, at - half));
      const hi = at + half;
      window.set({ lo, hi: hi >= live.length ? undefined : hi, older: [] });
      return found();
    }
    const cursor = Math.min(place + half, untracked(base));
    await read("older", cursor, (page) => (page.messages.length ? { lo: cursor - untracked(base) - page.messages.length, hi: cursor - untracked(base), older: page.messages } : undefined));
    return found();
  }

  const retry = () => {
    const failed = untracked(failure);
    if (!failed) return;
    failure.set(undefined);
    return failed.direction === "older" ? up() : down();
  };

  // A machine that is reachable again retries what failed for want of it.
  effect(() => {
    if (source.online?.() !== false && failure()?.offline) untracked(() => void retry());
  });

  return {
    /** The window's messages. */
    messages,
    /** The window's messages read from the store, before the chat's own. */
    held: () => window().older,
    /** The place in the store of the window's first message. */
    start: () => base() + window().lo,
    earlier,
    newer,
    /** Which way a read runs. */
    loading: () => reading(),
    /** Why the last read failed, and which way. */
    error: () => failure(),
    up,
    down,
    settle,
    latest,
    reveal,
    retry,
  };
}
