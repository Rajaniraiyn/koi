// Search over transcripts for the palette and the sidebar: what the typed words find in every machine's sessions. Each
// machine scans its own transcripts inside its store (`Host.search`), off the JS thread, and answers lines of context;
// nothing here reads a message. A search starts once the typed words have rested a moment, and a newer query drops the
// answer of an older one.
import { effect, signal, untracked } from "nsh";
import { revealMessage, searchHitKey, setSearchHits } from "../conversation/reveal";
import type { Host, SearchHit } from "../host";
import { hosts } from "./machines";
import { openSession } from "./nav";
import { open, page, query, type Entry } from "./palette";
import * as icon from "../ui/icon";

/** The characters a query needs before the transcripts are searched: a letter or two finds half of them. */
const minimum = 2;
/** Ms the typed words rest before a search starts. */
const rest = 120;

/**
 * Runs `search` for `typed()` once it has rested, while `active()`; `clear` when it stops being active or too short. `search`
 * answers whether its answer is still wanted by calling `stale`.
 */
function whenRested(typed: () => string, active: () => boolean, search: (words: string, stale: () => boolean) => Promise<void>, clear: () => void) {
  effect(() => {
    const words = typed().trim();
    const searching = active() && words.length >= minimum;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stale = false;
    untracked(() => {
      if (!searching) return clear();
      timer = setTimeout(() => void search(words, () => stale), rest);
    });
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });
}

/** Each machine's matches for `words`, a page of `limit`; a machine that cannot search, or fails, has none. */
const asked = (words: string, limit: number) =>
  Promise.all(hosts().map(async (host) => ({ host, hits: (await host.search?.(words, { limit }).catch(() => undefined))?.hits ?? [] })));

const found = signal<Entry[]>([]);

/** The entries the transcripts hold for the palette's query now; empty while it is not typed, on another page, or closed. */
export const transcriptEntries = () => found();

const entryOf = (host: Host, hit: SearchHit, words: string[]): Entry[] => {
  const session = host.sessions().find((each) => each.id === hit.session);
  if (!session) return [];
  return [{
    id: `found\n${host.id}\n${hit.session}\n${hit.ordinal}\n${hit.part}`,
    title: session.title,
    detail: hit.snippet,
    marks: hit.ranges,
    icon: hit.kind === "text" ? icon.chat : icon.terminal,
    group: "Transcripts",
    // The palette keeps the entries its filter finds in these words: the search already found them.
    keywords: words,
    age: session.updated,
    run: () => (revealMessage(host, session.id, hit.ordinal), openSession(host, session.id)),
    prefetch: () => host.prefetchChat?.(session.id),
  }];
};

/** Starts searching as the palette's query changes. Call once while rendering: it lasts as long as its owner. */
export function searchTranscripts() {
  whenRested(
    query,
    () => open() && !page(),
    async (words, stale) => {
      const answers = await asked(words, 8);
      if (!stale()) found.set(answers.flatMap(({ host, hits }) => hits.flatMap((hit) => entryOf(host, hit, words.split(/\s+/)))));
    },
    () => void (found().length && found.set([])),
  );
}

/** The most pages of matches the sidebar reads from each machine: it wants sessions, and many matches fall in a few. */
const sessionPages = 3;

/**
 * Keeps `into` the ids of the sessions whose transcripts hold the words of `typed()`, for the sidebar's search to list
 * beside those whose title does. Call once while rendering.
 */
export function searchSessions(typed: () => string, into: { set(ids: ReadonlySet<string>): void; (): ReadonlySet<string> }) {
  whenRested(
    typed,
    () => true,
    async (words, stale) => {
      const ids = new Set<string>();
      // The best hit of each session, the first the machine gives (hits come best first): what opening it from the list lands on.
      const best = new Map<string, number>();
      await Promise.all(
        hosts().map(async (host) => {
          let cursor: string | undefined;
          for (let read = 0; read < sessionPages && !stale(); read++) {
            const answer = await host.search?.(words, { limit: 100, cursor }).catch(() => undefined);
            if (!answer) return;
            for (const hit of answer.hits) {
              ids.add(hit.session);
              if (!best.has(searchHitKey(host, hit.session))) best.set(searchHitKey(host, hit.session), hit.ordinal);
            }
            cursor = answer.next;
            if (!cursor) return;
          }
        }),
      );
      if (stale()) return;
      setSearchHits(best);
      into.set(ids);
    },
    () => (setSearchHits(new Map()), void (into().size && into.set(new Set()))),
  );
}
