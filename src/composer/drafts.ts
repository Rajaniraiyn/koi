// Unsent prompts, kept per machine in this device's Storage (never on the machine: unsent text is the typist's, and a
// paired device lists the drafts it typed itself).
//
// A draft belongs to a place: an existing session (its key is the session's id) or a new conversation not started yet
// (`new\n<id>`, one per press of "new session", several per workspace). A session's draft shows on that session's own
// row (the sidebar's pen and preview) since the row is already the way back to it; a new conversation has no row, so
// it lists as a row of its own in its workspace until its first prompt makes the session (the draft then goes).
// A draft with no text and no files is no draft: it is not kept and never lists.
import { signal } from "nsh";
import { z } from "zod";
import type { Host } from "../host";
import { persistedRecord } from "../lib/persisted";
import { attachmentsOf, setAttachments } from "./files";

const entry = z.object({
  text: z.string(),
  /** When it was last typed in. */
  at: z.number(),
  /** A new conversation's workspace path (the machine's scratch folder for none). */
  place: z.string().optional(),
});

/** The longest draft kept between launches: Storage holds 5 MB for everything, so a larger paste lasts this run only. */
const keptLength = 256 * 1024;

// Keyed per place so a keystroke wakes that composer and its sidebar row only; written a beat after the last one.
const drafts = persistedRecord("drafts", entry, 300, { keeps: (draft) => draft.text.length <= keptLength });

const name = (host: Host, key: string) => `${host.id}\n${key}`;
const newPrefix = "new\n";

export const newDraftKey = (id: string) => `${newPrefix}${id}`;
export const makeDraftId = () => crypto.randomUUID().slice(0, 8);

export const draftOf = (host: Host, key: string) => drafts.get(name(host, key))?.text ?? "";

/** Keeps `text` as the draft of `key` (a new conversation's draft says its workspace as `place` once). */
export function setDraft(host: Host, key: string, text: string, place?: string) {
  const at = name(host, key);
  // Files alone keep a draft alive until they are sent or removed; they live in memory, so the kept record's entry
  // without text is dropped from the list after a relaunch.
  if (!text.trim() && !attachmentsOf(host, key).length) drafts.set(at, undefined);
  else drafts.set(at, { text, at: Date.now(), place: place ?? drafts.get(at)?.place });
  // A cleared draft (sent, or emptied) is written at once.
  if (!text) drafts.flush();
}

/** Drops a draft with its files, as the user's discard. */
export function discardDraft(host: Host, key: string) {
  setAttachments(host, key, []);
  setDraft(host, key, "");
}

/** Whether `key` holds a draft: text, or files. */
export const hasDraft = (host: Host, key: string) => !!draftOf(host, key).trim() || attachmentsOf(host, key).length > 0;

/** Moves a draft to another workspace, of this machine or another (its text and files go with it). */
export function moveDraft(from: Host, to: Host, key: string, place: string) {
  const text = draftOf(from, key);
  const files = attachmentsOf(from, key);
  if (from !== to) discardDraft(from, key);
  if (files.length && from !== to) setAttachments(to, key, files);
  setDraft(to, key, text, place);
}

/** A new conversation's draft as the sidebar lists it. */
export type NewDraft = { host: Host; id: string; key: string; path: string; text: string; files: number; updated: number };

/** The first line of the text, else what the files are. */
export function previewOf({ text, files }: { text: string; files: number }) {
  const line = text.split("\n").map((each) => each.trim()).find(Boolean);
  return line ?? `${files} ${files === 1 ? "attachment" : "attachments"}`;
}

/** Past this a discard asks first: a long text, or any file (its upload is lost with it). */
const largeText = 240;
export const isLarge = (draft: { text: string; files: number }) => draft.files > 0 || draft.text.trim().length > largeText;

/** Keys of drafts being promoted into their session: listed no more once it is made, so the row hands over to the
 * session's own in one frame, and again if the send fails. */
const promoting = signal<ReadonlySet<string>>(new Set());
export function holdDraft(host: Host, key: string) {
  const at = name(host, key);
  promoting.update((all) => new Set(all).add(at));
  return () => promoting.update((all) => new Set([...all].filter((each) => each !== at)));
}

/** `host`'s new-conversation drafts that hold something, newest typed first. */
export function newDrafts(host: Host): NewDraft[] {
  const prefix = name(host, newPrefix);
  const found = drafts.keys().flatMap((each) => {
    if (!each.startsWith(prefix) || promoting().has(each)) return [];
    const kept = drafts.get(each);
    const key = each.slice(host.id.length + 1);
    const files = attachmentsOf(host, key).length;
    if (!kept?.place || (!kept.text.trim() && !files)) return [];
    return [{ host, id: key.slice(newPrefix.length), key, path: kept.place, text: kept.text, files, updated: kept.at }];
  });
  return found.sort((a, b) => b.updated - a.updated);
}

/** Drops every new-conversation draft aimed at a workspace (it was removed). */
export function discardDraftsIn(host: Host, path: string) {
  for (const draft of newDrafts(host)) if (draft.path === path) discardDraft(host, draft.key);
}

/** Every draft typed for a machine the user forgot. */
export const forgetDraftsOf = (hostId: string) => drafts.forget((at) => at.startsWith(`${hostId}\n`));

/** Resolves once the kept drafts are in. */
export const draftsLoaded = drafts.loaded;
