// Unsent prompts, per session and kept on this device: leaving a session keeps
// what was typed, and the sidebar shows it.
import { signal, Storage } from "nsh";
import type { Host } from "../host";

const drafts = signal<Record<string, string>>({});
Storage.getItem("drafts").then((saved) => saved && drafts.set(JSON.parse(saved)));

const key = (host: Host, session: string) => `${host.name}\n${session}`;

export const draftOf = (host: Host, session: string) => drafts()[key(host, session)] ?? "";

export function setDraft(host: Host, session: string, text: string) {
  const { [key(host, session)]: _, ...rest } = drafts();
  drafts.set(text ? { ...rest, [key(host, session)]: text } : rest);
  void Storage.setItem("drafts", JSON.stringify(drafts()));
}
