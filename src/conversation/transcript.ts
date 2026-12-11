// The messages a conversation draws: the chat's own, and the pages before them the reader has scrolled up into.
//
// The chat holds the recent messages (`live`, the host's: the stream writes there) and the store has every other, in
// pages read by `history(before)`. `up` reads the page before what is held as the reader nears the top; held pages stay
// held while the view lives. NSH's `List` costs about the same at any length (it mounts only the rows near the
// viewport, keeps sparse sizes and diffs keys without full scans), so nothing is let go as the reader goes on.
//
// Reads belong to the transcript they started from: a result that comes after the session changed or the view went is
// dropped. A chat that moves forward (a mirror's recent window advances as turns start) keeps what
// slid out of it among the held pages, so nothing the reader sees goes away.
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { changeOf, noteChange } from "../host/changes";
import type { AgentMessage, AgentPart } from "../host/messages";
import { completeRun, elidedOf, stepsOf } from "../host/steps";
import { messageOf } from "../lib/errors";

/** The store's page: messages `history` gives at most. */
export const pageSize = 48;

type Page = { messages: AgentMessage[]; before?: number };

export type Source = {
  /** The chat's messages, in order (tracked). */
  live: () => readonly AgentMessage[];
  /** The place in the store of the chat's first message: where older messages end. None: nothing is older (tracked). */
  base: () => number | undefined;
  /** What reads the page of messages that ends before `before` (a place in the store); none: there is no store to read (tracked). */
  history: () => ((before: number) => Promise<Page>) | undefined;
  /** What reads the whole steps of `run` in the reply `message` at `ordinal`, where a page held only a preview of them; none: this host cannot (tracked). */
  steps?: () => ((message: string, ordinal: number, run: string) => Promise<AgentPart[]>) | undefined; // never rejects: none where it cannot be read
  /** Whether a read can reach its machine now. */
  online?: () => boolean;
  /** Names the session: another one is another transcript, which starts over (tracked). */
  key: () => string;
};

const sameMessages = (a: readonly AgentMessage[], b: readonly AgentMessage[]) => a === b || (a.length === b.length && a.every((message, index) => message === b[index]));

export function transcript(source: Source) {
  /** The messages before the chat's own, read from the store (or slid out of the chat), oldest first, and the session they belong to. */
  const kept = signal<{ key: string; messages: readonly AgentMessage[] }>({ key: untracked(source.key), messages: [] });
  const none: readonly AgentMessage[] = [];
  /** What is held for the session shown: another session's pages are never read, in the update that changes the session or after it. */
  const held = () => (kept().key === source.key() ? kept().messages : none);
  const hold = (messages: readonly AgentMessage[]) => kept.set({ key: untracked(source.key), messages });
  const reading = signal(false);
  const failure = signal<{ message: string; offline?: boolean }>();
  /** Counts the changes a read in flight must not outlive: another session, or a chat that came in or went. */
  let generation = 0;
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });

  const restart = () => {
    generation++;
    reading.set(false);
    failure.set(undefined);
    hold(none);
  };

  // A chat that moved forward keeps what slid out of it; another chat, or one that came in or went out, starts over.
  let previous = { key: untracked(source.key), live: untracked(source.live) };
  effect(() => {
    const key = source.key();
    const live = source.live();
    const was = previous;
    previous = { key, live };
    untracked(() => {
      if (key !== was.key) return restart();
      if (!was.live.length || !live.length) return was.live.length === live.length ? undefined : restart();
      const slid = was.live.findIndex((message) => message.id === live[0].id);
      if (slid < 0) return restart();
      // The store's base moves on by as many as slid out, so a read under way still ends where it meant to.
      if (slid > 0) hold([...held(), ...was.live.slice(0, slid)]);
    });
  });

  /** What the conversation draws: the held pages, then the chat's own. */
  let built: { older: readonly AgentMessage[]; live: readonly AgentMessage[]; list: readonly AgentMessage[] } | undefined;
  const messages = computed<readonly AgentMessage[]>((before) => {
    const older = held();
    const live = source.live();
    if (!older.length) return live;
    const list = [...older, ...live];
    // The chat's change carries over, its places moved past the held pages (`host/changes.ts`).
    const change = changeOf(live);
    if (change && before && built?.list === before && built.older === older && built.live === change.from) {
      noteChange(list, { from: before, places: new Set([...change.places].map((place) => place + older.length)) });
    }
    built = { older, live, list };
    return list;
  }, { equals: (a, b) => a === b || (!changeOf(b)?.places.size && sameMessages(a, b)) });

  /** The place in the store of the first message held, where the next read ends. */
  const cursor = () => (source.base() ?? 0) - held().length;
  /** Whether the store has more before what is held. */
  const earlier = computed(() => !!source.history() && cursor() > 0);

  /** The read under way, so a caller that needs the page waits for it rather than finding `up` a no-op. */
  let inflight: Promise<void> | undefined;

  /** Reads the page before what is held, if none is being read; its result applies only to the transcript it started from. */
  async function up() {
    const history = untracked(source.history);
    const before = untracked(cursor);
    if (!history || before <= 0 || untracked(reading) || disposed) return;
    const mine = generation;
    failure.set(undefined);
    if (source.online && !source.online()) return failure.set({ message: "Offline", offline: true });
    reading.set(true);
    let read: Promise<void> | undefined;
    read = (async () => {
      try {
        const page = await history(before);
        if (disposed || mine !== generation) return;
        if (page.messages.length) hold([...page.messages, ...untracked(held)]);
      } catch (error) {
        if (!disposed && mine === generation) failure.set({ message: messageOf(error) });
      } finally {
        if (!disposed && mine === generation) reading.set(false);
        if (inflight === read) inflight = undefined;
      }
    })();
    inflight = read;
    await read;
  }

  /**
   * Holds the pages back to the one with `ordinal` (a place in the store), each read after the last: the list is one
   * unbroken run of messages, so what lies between the held pages and a far prompt is read too, a page at a time, and no
   * more than that. The session's own transcript starting over (its chat came in, or went) does not end it: the read goes on
   * from what is held then. Resolves whether `ordinal` is held, false where a read failed, the session changed or the view went.
   */
  async function reach(ordinal: number) {
    const session = untracked(source.key);
    const here = () => !disposed && untracked(source.key) === session;
    while (here() && untracked(cursor) > ordinal) {
      const before = untracked(cursor);
      const mine = generation;
      if (inflight) await inflight;
      else await up();
      if (untracked(failure)) break;
      if (generation === mine && untracked(cursor) >= before && !inflight) break;
    }
    return here() && untracked(cursor) <= ordinal;
  }

  /** The runs being read whole, by reply and run: a run opened twice is read once, and both wait for that read. */
  const filling = new Map<string, Promise<void>>();

  /**
   * Puts the whole steps of `run` in place of the preview a held page carries of them (`host/steps.ts`), reading them once.
   * Resolves when they are in (or at once for a run already whole, or one in the chat's own messages, which is never previewed).
   * A read that fails leaves the preview, and opening the run again reads again (`run-reader.ts`).
   */
  function fill(run: string): Promise<void> {
    const read = source.steps ? untracked(source.steps) : undefined;
    const message = untracked(held).find((page) => stepsOf(page, run).some((part) => elidedOf(part)));
    const mark = message && stepsOf(message, run).map(elidedOf).find((found) => found !== undefined);
    if (!read || !message || !mark) return Promise.resolve();
    const id = `${message.id}\n${run}`;
    const reading = filling.get(id);
    if (reading) return reading;
    const mine = generation;
    const started = read(message.id, mark.ordinal, run).then((steps) => {
      if (!disposed && mine === generation && steps.length) hold(untracked(held).map((page) => (page.id === message.id ? completeRun(page, run, steps) : page)));
    }).finally(() => filling.delete(id));
    filling.set(id, started);
    return started;
  }

  const retry = () => {
    if (!untracked(failure)) return;
    failure.set(undefined);
    return up();
  };

  // A machine that is reachable again retries what failed for want of it.
  effect(() => {
    if (source.online?.() !== false && failure()?.offline) untracked(() => void retry());
  });

  return {
    /** What the conversation draws. */
    messages,
    /** The messages held before the chat's own. */
    held: () => held(),
    earlier,
    /** The place in the store of the first message held: the prompts before it are not drawn yet. */
    cursor: () => cursor(),
    reach,
    fill,
    /** Whether a read of an earlier page runs. */
    loading: () => reading(),
    /** Why the last read failed. */
    error: () => failure(),
    up,
    retry,
  };
}
