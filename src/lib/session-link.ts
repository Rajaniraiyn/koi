// The `koi://session` link: names a session by its machine's id, its own id and the workspace it was in. The app opens it
// (`app/intent.ts`); an agent that delegates pastes it so the user can open a child (`host/delegate/tools.ts`).
import type { TextViewBlock, TextViewDocument, TextViewInline } from "nsh/base";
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

/** The custom block a link alone in its paragraph becomes, and the view draws as a card. */
export const cardName = "koiCard";

/** The URL of a link written as itself (`https://…`, `<https://…>`), none for one with words of its own (`[words](https://…)`). */
function bareUrl(link: Extract<TextViewInline, { type: "link" }>) {
  const [text] = link.content;
  return link.content.length === 1 && text?.type === "text" && text.text === link.url ? link.url : undefined;
}

/**
 * `document` with each paragraph that holds only a session link made a card block. While the text still streams, its
 * last block is left alone: a link half-typed is not a session yet.
 */
export function withCards(document: TextViewDocument, streaming = false): TextViewDocument {
  const last = document.blocks.length - 1;
  return {
    ...document,
    blocks: document.blocks.map((block, index): TextViewBlock => {
      if (block.type !== "paragraph" || block.content.length !== 1 || (streaming && index === last)) return block;
      const [only] = block.content;
      const url = only?.type === "link" ? bareUrl(only) : only?.type === "custom" ? only.text?.trim() : undefined;
      return url && targetOfLink(url) ? { type: "custom", name: cardName, attributes: { url } } : block;
    }),
  };
}

/** The Markdown extension that makes a session link in text a chip (`renderCustom`: `chipName`). */
export const chipName = "koiChip";
export const sessionExtensions = [{ name: chipName, pattern: bareLinkPattern }];
