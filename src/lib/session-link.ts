// The `koi://session` link: names a session by its machine's id, its own id and the workspace it was in. The app opens it
// (`app/intent.ts`); an agent that delegates pastes it so the user can open a child (`host/delegate/tools.ts`).
import { z } from "zod";
import { thisHost } from "../host/storage";

/** The session to open: its machine's and its own id, and the workspace it was in (to fall back to if it is gone). */
export const targetSchema = z.object({ host: z.string(), session: z.string(), workspace: z.string().optional() });
export type SessionTarget = z.infer<typeof targetSchema>;

/** `koi://session?host=…&id=…&workspace=…`, the link form of `target`. */
export function sessionLink({ host, session, workspace }: SessionTarget) {
  const link = new URL("koi://session");
  link.searchParams.set("host", host);
  link.searchParams.set("id", session);
  if (workspace) link.searchParams.set("workspace", workspace);
  return link.toString();
}

/** The session a `koi://session` link names. */
export function targetOfLink(url: string): SessionTarget | undefined {
  const link = URL.parse(url);
  const host = link?.searchParams.get("host");
  const session = link?.searchParams.get("id");
  if (link?.protocol !== "koi:" || link.host !== "session" || !host || !session) return undefined;
  return { host, session, workspace: link.searchParams.get("workspace") ?? undefined };
}

/** A bare `koi://session` link in text (Rust `regex`, for a Markdown extension): up to a space or a closing mark, not the sentence's own punctuation after it. */
export const bareLinkPattern = "koi://session\\?[^\\s<>\"'`)\\]]*[^\\s<>\"'`)\\].,;:!?]";

/**
 * `target` as the machine `viewing` (the one whose conversation the link is in) means it: a link names its machine by
 * that machine's own id, so `this` in a reply from a machine this device mirrors is that machine, not this device.
 */
export function targetFrom(target: SessionTarget, viewing?: { id: string; connection?: unknown }): SessionTarget {
  return target.host === thisHost && viewing?.connection ? { ...target, host: viewing.id } : target;
}

/** The fence language that carries a link alone on its line to its card. */
export const cardLanguage = "koi-session";

/**
 * `markdown` with each link that is alone on its line (outside code) made a block the view draws as a card. While the
 * text still streams, its unfinished last line is left alone: a link half-typed is not a session yet.
 */
export function cardsOf(markdown: string, streaming = false) {
  if (!markdown.includes("koi://session")) return markdown;
  const lines = markdown.split("\n");
  let fence: string | undefined;
  return lines
    .map((line, index) => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark) fence = fence ? (mark.startsWith(fence[0]) && mark.length >= fence.length ? undefined : fence) : mark;
      if (fence || mark || (streaming && index === lines.length - 1)) return line;
      const url = /^\s*(?:<)?(koi:\/\/session\?\S+?)(?:>)?\s*$/.exec(line)?.[1];
      return url && targetOfLink(url) ? `\`\`\`${cardLanguage}\n${url}\n\`\`\`` : line;
    })
    .join("\n");
}
