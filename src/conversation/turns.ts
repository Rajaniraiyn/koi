// A turn is a prompt and the agent's reply. Unchanged turns are returned as in `before`, so only the streaming row changes.
import type { AgentMessage } from "../host/messages";
import { parentOf } from "../host/messages";

export type Turn = { key: string; messages: AgentMessage[] };

const sameTurn = (a: Turn, b: Turn) => a.key === b.key && a.messages.length === b.messages.length && a.messages.every((message, index) => message === b.messages[index]);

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

export const sameTurns = (a: readonly Turn[], b: readonly Turn[]) => a.length === b.length && a.every((turn, index) => turn === b[index]);

/** A message's own text, excluding subagent steps. */
export const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" && !parentOf(part) ? [part.text] : [])).join("\n\n").trim();

export const lastPrompt = (messages: readonly AgentMessage[]) => messages.findLast((message) => message.role === "user");
