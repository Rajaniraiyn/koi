// A turn is a prompt and the agent's reply, or an autonomous reply (one that begins with a wake marker) on its own. Unchanged turns are returned as in `before`, so only the rows that changed change.
import type { AgentMessage } from "../host/messages";
import { changeOf } from "../host/changes";
import { parentOf, wakeOf } from "../host/messages";

/** A prompt, or an autonomous reply the agent began unprompted: each starts a turn. */
export const startsTurn = (message: AgentMessage) => message.role === "user" || wakeOf(message) !== undefined;

export type Turn = { key: string; messages: AgentMessage[] };

function matchesAt(turn: Turn, messages: readonly AgentMessage[], index: number): boolean {
  for (const message of turn.messages) {
    turnWork.messages++;
    if (messages[index++] !== message) return false;
  }
  return true;
}

/** What the grouping read, for the budget tests (`chunk-budget.test.tsx`): messages looked at, turns stepped over. */
export const turnWork = { messages: 0, turns: 0 };

/** The list of messages each result of `turnsOf` was made from, so a change told for that list applies to the result. */
const sources = new WeakMap<readonly Turn[], readonly AgentMessage[]>();

/** `messages[start, end)` as turns, each starting at a message that starts one (the first, whatever it is). */
function grouped(messages: readonly AgentMessage[], start: number, end: number) {
  const made: Turn[] = [];
  let open: Turn | undefined;
  for (let index = start; index < end; index++) {
    const message = messages[index];
    turnWork.messages++;
    if (open && !startsTurn(message)) open.messages.push(message);
    else made.push((open = { key: message.id, messages: [message] }));
  }
  return made;
}

/** The turns that `made` makes of those it replaces: a turn between the same messages it had keeps its object. */
function reusing(made: Turn[], replaced: readonly Turn[]) {
  const prior = new Map(replaced.map((turn) => [turn.key, turn]));
  for (const [index, turn] of made.entries()) {
    const was = prior.get(turn.key);
    if (was && was.messages.length === turn.messages.length && matchesAt(was, turn.messages, 0)) made[index] = was;
  }
  return made;
}

/**
 * The turns of `messages` when the chat told what it changed (`host/changes.ts`) from the list `before` was made of: the turns
 * from the first replaced reply's to the last's are made again, found from the end, and those around are kept. None when
 * the change is not told, or is not a replacement or an append.
 */
function advanced(messages: readonly AgentMessage[], before: readonly Turn[]): Turn[] | undefined {
  const change = changeOf(messages);
  if (!change || sources.get(before) !== change.from || messages.length < change.from.length) return;
  let low = Infinity;
  let high = -1;
  for (const place of change.places) {
    low = Math.min(low, place);
    high = Math.max(high, place);
  }
  if (high >= messages.length) return;
  // The turn holding the first change, counted back from the end: the tail of a long session is what streams.
  let first = before.length;
  let start = change.from.length;
  while (first > 0 && start > low) {
    turnWork.turns++;
    start -= before[--first].messages.length;
  }
  // A changed reply that no longer starts a turn joins the one before it.
  while (first > 0 && !startsTurn(messages[start])) {
    turnWork.turns++;
    start -= before[--first].messages.length;
  }
  let last = first;
  let end = start;
  const grown = messages.length !== change.from.length;
  while (last < before.length && (grown || end <= high)) {
    turnWork.turns++;
    end += before[last++].messages.length;
  }
  const made = reusing(grouped(messages, start, grown ? messages.length : end), before.slice(first, last));
  return [...before.slice(0, first), ...made, ...before.slice(last)];
}

/**
 * The turns of `messages`, given `before`, the turns of the messages they replace. A streamed chunk, an older page or an
 * edited call costs the turns it changed, however long the session: where the chat says which replies it replaced, only those
 * turns are read; otherwise the turns before the first change and those after the last are kept as they were, and only the
 * messages between are read and made into turns.
 */
export function turnsOf(messages: readonly AgentMessage[], before: readonly Turn[] = []): Turn[] {
  const result = advanced(messages, before) ?? scanned(messages, before);
  sources.set(result, messages);
  return result;
}

function scanned(messages: readonly AgentMessage[], before: readonly Turn[]): Turn[] {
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
  // A replay correction can give a turn between the same messages it had: it keeps its object.
  const made = reusing(grouped(messages, start, end), before.slice(first, last));
  return [...before.slice(0, first), ...made, ...before.slice(last)];
}

/** Whether two lists hold the same turns; compared from the end, where a streamed reply changes one. */
export const sameTurns = (a: readonly Turn[], b: readonly Turn[]) => {
  if (a.length !== b.length) return false;
  for (let index = a.length - 1; index >= 0; index--) if (a[index] !== b[index]) return false;
  return true;
};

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
