// A turn is a prompt and the agent's reply, or an autonomous reply (one that begins with a wake marker) on its own. Unchanged turns are returned as in `before`, so only the rows that changed change.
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

/**
 * The turns of `messages`, given `before`, the turns of the messages they replace: the turns before the first change and
 * those after the last are kept as they were, and only the messages between are read and made into turns. A streamed
 * chunk, an older page or an edited call costs the turns it changed, however long the session.
 */
export function turnsOf(messages: readonly AgentMessage[], before: readonly Turn[] = []): Turn[] {
  // The unchanged start: a turn holds while its messages are where they were and the message after it starts a turn (a
  // newly appended reply extends the last). A turn's head is known to start one, so only a message not seen there is asked.
  let first = 0;
  let start = 0;
  for (; first < before.length; first++) {
    const turn = before[first];
    const end = start + turn.messages.length;
    const next = messages[end];
    if (end > messages.length || (next && next !== before[first + 1]?.messages[0] && !startsTurn(next)) || !matchesAt(turn, messages, start)) break;
    start = end;
  }
  // The unchanged end, back to the start's. Every head started its turn but the first turn's, which led the messages:
  // led by others now (an older page), it is asked.
  let last = before.length;
  let end = messages.length;
  while (last > first) {
    const turn = before[last - 1];
    const from = end - turn.messages.length;
    if (from < start || !matchesAt(turn, messages, from) || (last === 1 && from > 0 && !startsTurn(turn.messages[0]))) break;
    last--;
    end = from;
  }

  const made: Turn[] = [];
  let open: Turn | undefined;
  for (let index = start; index < end; index++) {
    const message = messages[index];
    if (open && !startsTurn(message)) open.messages.push(message);
    else made.push((open = { key: message.id, messages: [message] }));
  }
  // A replay correction can give a turn between the same messages it had: it keeps its object.
  const prior = new Map(before.slice(first, last).map((turn) => [turn.key, turn]));
  for (const [index, turn] of made.entries()) {
    const was = prior.get(turn.key);
    if (was && was.messages.length === turn.messages.length && matchesAt(was, turn.messages, 0)) made[index] = was;
  }
  return [...before.slice(0, first), ...made, ...before.slice(last)];
}

export const sameTurns = (a: readonly Turn[], b: readonly Turn[]) => a.length === b.length && a.every((turn, index) => turn === b[index]);

const texts = new WeakMap<AgentMessage, string>();
/** A message's own text, excluding subagent steps. A published message never changes (a change is a new message), so
 * its text is read once: every prompt the composer recalls costs nothing when another changes. */
export function textOf(message: AgentMessage) {
  const known = texts.get(message);
  if (known !== undefined) return known;
  const text = message.parts.flatMap((part) => (part.type === "text" && !parentOf(part) ? [part.text] : [])).join("\n\n").trim();
  texts.set(message, text);
  return text;
}

export const lastPrompt = (messages: readonly AgentMessage[]) => messages.findLast((message) => message.role === "user");
