// Unsent prompts, per session and kept on this device: leaving a session keeps
// what was typed, and the sidebar shows it.
import { z } from "zod";
import type { Host } from "../host";
import { persisted } from "../lib/persisted";

const drafts = persisted<Record<string, string>>("drafts", {}, z.record(z.string(), z.string()));

const key = (host: Host, session: string) => `${host.name}\n${session}`;

export const draftOf = (host: Host, session: string) => drafts()[key(host, session)] ?? "";

export function setDraft(host: Host, session: string, text: string) {
  const { [key(host, session)]: _, ...rest } = drafts();
  drafts.set(text ? { ...rest, [key(host, session)]: text } : rest);
}
