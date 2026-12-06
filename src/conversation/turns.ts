// A conversation as turns: a prompt and what the agent did with it, the list's
// rows. The chat shares every message a chunk did not change, so a turn whose
// messages are the same is given back as it was (`before`): the list sees one
// changed row while a reply streams, the rail and the prompt history none.
import type { ImageAttachment } from "../composer/images";
import type { AgentMessage } from "../host/messages";
import { parentOf } from "../host/messages";

export type Turn = { key: string; messages: AgentMessage[] };

const sameTurn = (a: Turn, b: Turn) => a.key === b.key && a.messages.length === b.messages.length && a.messages.every((message, index) => message === b.messages[index]);

/** Messages as turns: each user message starts one. */
export function turnsOf(messages: readonly AgentMessage[], before: readonly Turn[] = []): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    const last = turns.at(-1);
    if (last && message.role !== "user") last.messages.push(message);
    else turns.push({ key: message.id, messages: [message] });
  }
  const prior = new Map(before.map((turn) => [turn.key, turn]));
  return turns.map((turn) => {
    const was = prior.get(turn.key);
    return was && sameTurn(was, turn) ? was : turn;
  });
}

/** Whether two lists of turns are the same turns. */
export const sameTurns = (a: readonly Turn[], b: readonly Turn[]) => a.length === b.length && a.every((turn, index) => turn === b[index]);

/** A message's own words: not a subagent's, whose steps sit in it marked with their parent tool call. */
export const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" && !parentOf(part) ? [part.text] : [])).join("\n\n").trim();

/** A prompt's images as they were sent: its `file` parts' `data:` URLs back as attachments. */
export const imagesOf = (message: AgentMessage): ImageAttachment[] =>
  message.parts.flatMap((part) => {
    const data = part.type === "file" ? /^data:([^;,]+);base64,(.*)$/s.exec(part.url) : null;
    return part.type === "file" && data ? [{ mediaType: data[1], data: data[2], name: part.filename }] : [];
  });

/** The last prompt the user sent. */
export const lastPrompt = (messages: readonly AgentMessage[]) => messages.findLast((message) => message.role === "user");
