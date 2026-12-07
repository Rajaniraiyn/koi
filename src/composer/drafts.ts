import { z } from "zod";
import type { Host } from "../host";
import { persistedRecord } from "../lib/persisted";

// Keyed per session so a keystroke wakes that session's composer and sidebar row only; written a beat after the last one.
const drafts = persistedRecord("drafts", z.string(), 300);

const key = (host: Host, session: string) => `${host.id}\n${session}`;

export const draftOf = (host: Host, session: string) => drafts.get(key(host, session)) ?? "";

export function setDraft(host: Host, session: string, text: string) {
  drafts.set(key(host, session), text || undefined);
  // A cleared draft (sent, or emptied) is written at once.
  if (!text) drafts.flush();
}
