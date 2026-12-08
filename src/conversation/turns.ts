// A turn is a prompt and the agent's reply, or an autonomous reply (one that begins with a wake marker) on its own. Unchanged turns are returned as in `before`, so only the streaming row changes.
import type { AgentMessage } from "../host/messages";
import { parentOf, wakeOf } from "../host/messages";

/** A prompt, or an autonomous reply the agent began unprompted: each starts a turn. */
export const startsTurn = (message: AgentMessage) => message.role === "user" || wakeOf(message) !== undefined;

export type Turn = { key: string; messages: AgentMessage[] };

function matchesAt(turn: Turn, messages: readonly AgentMessage[], index: number): boolean {
  for (const message of turn.messages) {
    if (messages[index++] !== message) return false;
  }
  return true;
}

export function turnsOf(messages: readonly AgentMessage[], before: readonly Turn[] = []): Turn[] {
  const turns: Turn[] = [];
  let start = 0;
  for (const turn of before) {
    const end = start + turn.messages.length;
    // A newly appended assistant message can extend the previous last turn.
    if (end > messages.length || (end < messages.length && !startsTurn(messages[end])) || !matchesAt(turn, messages, start)) break;
    turns.push(turn);
    start = end;
  }

  const reused = turns.length;
  let last: Turn | undefined;
  for (let index = start; index < messages.length; index++) {
    const message = messages[index];
    if (last && !startsTurn(message)) last.messages.push(message);
    else {
      last = { key: message.id, messages: [message] };
      turns.push(last);
    }
  }

  // History prepends and replay corrections can still leave unchanged turns after the first difference.
  if (reused === turns.length || reused === before.length) return turns;
  const prior = new Map<string, Turn>();
  for (let index = reused; index < before.length; index++) {
    const turn = before[index];
    prior.set(turn.key, turn);
  }
  for (let index = reused; index < turns.length; index++) {
    const turn = turns[index];
    const was = prior.get(turn.key);
    if (was && was.messages.length === turn.messages.length && matchesAt(was, turn.messages, 0)) turns[index] = was;
  }
  return turns;
}

export const sameTurns = (a: readonly Turn[], b: readonly Turn[]) => a.length === b.length && a.every((turn, index) => turn === b[index]);

/** A message's own text, excluding subagent steps. */
export const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" && !parentOf(part) ? [part.text] : [])).join("\n\n").trim();

export const lastPrompt = (messages: readonly AgentMessage[]) => messages.findLast((message) => message.role === "user");
