// Landing on a message a search found. A hit names a session and the message's place in the store (`ordinal`); the conversation
// that shows the session reads the pages back to it (`transcript.reach`), scrolls to its turn and flashes it (`flash.ts`).
// Two ways in: the palette's entry asks for its hit as it opens the session (`revealMessage`), and the sidebar's search, which
// opens sessions by a plain press, leaves the best hit of each session it found (`searchHits`) for the conversation to read as
// it comes to show that session. Neither changes what the session's own scroll position restores to once the search is over.
import { signal, untracked } from "nsh";
import type { Host } from "../host";

const keyOf = (host: Host, session: string) => `${host.id}\n${session}`;

export type Reveal = { key: string; ordinal: number };
const asked = signal<Reveal>();

/** Asks the conversation of `session` to land on the message at `ordinal` once it shows it. */
export const revealMessage = (host: Host, session: string, ordinal: number) => asked.set({ key: keyOf(host, session), ordinal });

/** What is asked of `session`'s conversation (tracked). */
export const revealOf = (host: Host, session: string) => {
  const found = asked();
  return found?.key === keyOf(host, session) ? found : undefined;
};

/** The ask is met (or given up): it is not asked again. */
export const revealed = (ask: Reveal) => untracked(() => asked() === ask && asked.set(undefined));

/** The best hit of each session the sidebar's search found, by machine and session. At most the sessions one search reads (a few hundred entries); replaced as the search changes, empty when it ends. */
let sidebar: ReadonlyMap<string, number> = new Map();
export const setSearchHits = (hits: ReadonlyMap<string, number>) => void (sidebar = hits);
export const searchHitKey = keyOf;

/** The ask the sidebar's search leaves for `session`, if it found a message there. */
export const searchHitOf = (host: Host, session: string): Reveal | undefined => {
  const ordinal = sidebar.get(keyOf(host, session));
  return ordinal === undefined ? undefined : { key: keyOf(host, session), ordinal };
};
