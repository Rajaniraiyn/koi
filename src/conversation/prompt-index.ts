// Every prompt of a session as the rail lists it, drawn from the store, not from the messages held.
//
// The conversation holds the recent messages and the pages the reader scrolled up into, so a long session's rail made
// of those would stop at the oldest page held. The store keeps a row per prompt (`prompts`: its place, a short preview);
// `Host.promptIndex` reads all of them in one query that touches no transcript page (a host without it, a mirror, is
// paged through `Host.prompts`). It is read once as a session opens, and only where the store has prompts before what
// the chat holds. From then on the rail follows the messages drawn: the index's prompts older than the first message
// drawn, then each prompt drawn (held pages and the chat's), so a prompt just sent, an edit that truncated the
// transcript or a page scrolled into place changes the rail by itself, with no second read.
import { cleanup, computed, effect, signal, untracked } from "nsh";
import type { Host, PromptEntry } from "../host";
import type { AgentMessage } from "../host/messages";
import { sameItems } from "../lib/same";
import { textOf } from "./turns";

/** The words a tick or the scrubber shows are cut here, a few lines of a long prompt. */
const previewLength = 280;

/** A prompt on one run of lines, cut short; an empty one (images only) says so. */
export const previewOf = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > previewLength ? `${flat.slice(0, previewLength - 1).trimEnd()}…` : flat || "Prompt with images";
};

/**
 * A prompt as the rail shows it. `ordinal` is its place in the store, where the store knows it (a prompt not stored yet
 * has none, and is always drawn); `text` is read only while a tick or the scrubber shows it; `time` when it was sent.
 */
export type RailEntry = { id: string; ordinal?: number; text: () => string; time?: number };

/** The most pages a host without `promptIndex` is read through. */
const mostPages = 400;

/** Every prompt of `id` on `host`, oldest first: one query where the host has it, else its pages walked back. */
export async function readPrompts(host: Pick<Host, "promptIndex" | "prompts">, id: string): Promise<PromptEntry[]> {
  if (host.promptIndex) return host.promptIndex(id);
  const read = host.prompts?.bind(host);
  if (!read) return [];
  const found: PromptEntry[] = [];
  let before: number | undefined;
  for (let pages = 0; pages < mostPages; pages++) {
    const page = await read(id, before);
    // A page is newest first; the list is oldest first.
    found.unshift(...[...page.rows].reverse());
    before = page.before;
    if (before === undefined) break;
  }
  return found;
}

export type PromptIndexSource = {
  host: () => Host;
  session: () => string;
  /** Names the session: another one is another index (tracked). */
  key: () => string;
  /** Whether the store has prompts before what the chat holds, so the index is worth a read (tracked). */
  older: () => boolean;
  /** The place in the store of the first message drawn: the index's prompts before it are the ones not drawn (tracked). */
  cursor: () => number;
  /** The user's messages drawn, oldest first (tracked). */
  users: () => readonly AgentMessage[];
};

/** The rail's prompts, oldest first (tracked). A streamed word changes none of them. */
export function promptIndex(source: PromptIndexSource) {
  const stored = signal<{ key: string; entries: readonly RailEntry[] }>();
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  // One read per session open; a failed one leaves the rail to the messages drawn, and the next open asks again.
  let asked: string | undefined;
  effect(() => {
    const key = source.key();
    if (!source.older() || asked === key) return;
    asked = key;
    untracked(() => {
      void readPrompts(source.host(), source.session())
        .then((rows) => {
          if (disposed || asked !== key) return;
          stored.set({ key, entries: rows.map(({ id, ordinal, preview, created }) => ({ id, ordinal, text: () => preview, time: created })) });
        })
        .catch(() => {
          if (asked === key) asked = undefined;
        });
    });
  });

  // Each prompt drawn keeps its entry, so an older page or a new prompt remakes no other one.
  const drawn = new WeakMap<AgentMessage, RailEntry>();
  const entryOf = (message: AgentMessage): RailEntry => {
    const known = drawn.get(message);
    if (known) return known;
    const made = { id: message.id, text: () => textOf(message), time: message.metadata?.createdAt };
    drawn.set(message, made);
    return made;
  };

  return computed<readonly RailEntry[]>(
    () => {
      const read = stored();
      const before = read && read.key === source.key() ? read.entries.filter(({ ordinal }) => ordinal !== undefined && ordinal < source.cursor()) : [];
      return [...before, ...source.users().map(entryOf)];
    },
    { equals: sameItems },
  );
}
