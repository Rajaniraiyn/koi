import { expect, test } from "nsh/test";
import { noteChange } from "../host/changes";
import type { AgentMessage } from "../host/messages";
import { untaken } from "./segments";
import { sameTurns, turnsOf, turnWork } from "./turns";

const message = (id: string, role: AgentMessage["role"], ...parts: object[]) => ({ id, role, parts }) as AgentMessage;

test("each prompt starts a turn that holds the replies after it", () => {
  const turns = turnsOf([message("a", "user"), message("b", "assistant"), message("c", "assistant"), message("d", "user"), message("e", "assistant")]);
  expect(turns.map((turn) => [turn.key, turn.messages.map((each) => each.id)])).toEqual([["a", ["a", "b", "c"]], ["d", ["d", "e"]]]);
});

test("given the turns made before, a turn whose messages are the same is the same turn", () => {
  const prompt = message("a", "user");
  const reply = message("b", "assistant", { type: "text", text: "Hel" });
  const before = turnsOf([prompt, reply, message("c", "user"), message("d", "assistant")]);
  // A streamed word replaces the reply in the last turn only.
  const after = turnsOf([prompt, reply, before[1].messages[0], message("d", "assistant", { type: "text", text: "Hello" })], before);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).not.toBe(before[1]);
  expect(sameTurns(turnsOf([prompt, reply], before), [before[0]])).toBe(true);
});

test("a late reply extends the live turn and the next prompt reuses the completed turn", () => {
  const messages = [message("a", "user"), message("b", "assistant"), message("c", "user"), message("d", "assistant")];
  const before = turnsOf(messages);
  const lateReply = message("e", "assistant");
  const extended = turnsOf([...messages, lateReply], before);
  expect(extended[0]).toBe(before[0]);
  expect(extended[1]).not.toBe(before[1]);
  expect(extended[1].messages).toEqual([...messages.slice(2), lateReply]);
  expect(before[1].messages).toEqual(messages.slice(2));

  const next = turnsOf([...messages, lateReply, message("f", "user")], extended);
  expect(next[0]).toBe(extended[0]);
  expect(next[1]).toBe(extended[1]);
});

test("prepending a page merges a split turn and preserves unchanged later turns", () => {
  const reply = message("b", "assistant");
  const prompt = message("c", "user");
  const final = message("d", "assistant");
  const before = turnsOf([reply, prompt, final]);
  const older = message("a", "user");
  const after = turnsOf([older, reply, prompt, final], before);
  expect(after[0].messages).toEqual([older, reply]);
  expect(after[1]).toBe(before[1]);
  expect(turnsOf([prompt, final], after)[0]).toBe(after[1]);
});

test("an edit in an old turn makes that turn again and keeps every other, reading only its messages", () => {
  const messages = Array.from({ length: 12 }, (_, index) => message(`m${index}`, index % 3 === 0 ? "user" : "assistant"));
  const read = new Set<string>();
  const counted = messages.map((each) => ({ ...each, get parts() { read.add(each.id); return each.parts; } }) as AgentMessage);
  const before = turnsOf(counted);
  read.clear();
  const edited = { ...messages[4], parts: [{ type: "text", text: "changed" }] } as AgentMessage;
  const after = turnsOf(counted.with(4, edited), before);
  expect(after.map((turn, index) => turn === before[index])).toEqual([true, false, true, true]);
  expect(after[1].messages[1]).toBe(edited);
  expect([...read]).toEqual(["m5"]);
});

test("a replayed message wrapper rebuilds its turn and preserves later turns", () => {
  const prompt = message("a", "user");
  const reply = message("b", "assistant", { type: "text", text: "Hello" });
  const next = message("c", "user");
  const final = message("d", "assistant");
  const before = turnsOf([prompt, reply, next, final]);
  const replay = { ...reply };
  const after = turnsOf([prompt, replay, next, final], before);
  expect(after[0]).not.toBe(before[0]);
  expect(after[0].messages[1]).toBe(replay);
  expect(after[0].messages[1].parts).toBe(reply.parts);
  expect(after[1]).toBe(before[1]);
});

test("a steer the agent has not taken in is untaken, until a steering message answers it", () => {
  const steer = { type: "data-steer", id: "s1", data: { text: "Use bun" } };
  expect(untaken(message("m", "assistant", steer))).toEqual([{ key: "s1", text: "Use bun", files: [] }]);
  expect(untaken(message("m", "assistant", steer, { type: "steering-message", id: "s1", parts: [{ type: "text", text: "Use bun" }] }))).toEqual([]);
  // Its files wait with it.
  const shot = { type: "file" as const, mediaType: "image/png", url: "data:image/png;base64,iVBORw0KGgo=", filename: "shot.png" };
  expect(untaken(message("m", "assistant", { type: "data-steer", id: "s2", data: { text: "", files: [shot] } }))).toEqual([{ key: "s2", text: "", files: [shot] }]);
});

test("a change the chat tells makes the turns of those replies alone, the same turns as reading the whole list", () => {
  const first = Array.from({ length: 200 }, (_, at) => message(`m${at}`, at % 3 === 0 ? "user" : "assistant"));
  const before = turnsOf(first);
  const shape = (turns: readonly { key: string; messages: AgentMessage[] }[]) => turns.map((turn) => [turn.key, turn.messages.map((each) => each.id)]);
  // A reply grows, one is appended, a prompt is appended, a reply in the middle is replaced, and a reply becomes a wake that starts a turn.
  const grown = first.with(199, message("m199", "assistant", { type: "text", text: "more" }));
  noteChange(grown, { from: first, places: new Set([199]) });
  const spent = { ...turnWork };
  const next = turnsOf(grown, before);
  expect(turnWork.messages - spent.messages).toBeLessThanOrEqual(4);
  expect(shape(next)).toEqual(shape(turnsOf(grown)));
  expect(next[0]).toBe(before[0]);
  const appended = [...grown, message("m200", "assistant")];
  noteChange(appended, { from: grown, places: new Set([200]) });
  expect(shape(turnsOf(appended, next))).toEqual(shape(turnsOf(appended)));
  const prompted = [...appended, message("m201", "user")];
  noteChange(prompted, { from: appended, places: new Set([201]) });
  expect(shape(turnsOf(prompted, turnsOf(appended, next)))).toEqual(shape(turnsOf(prompted)));
  const edited = prompted.with(50, message("m50", "assistant", { type: "text", text: "edit" }));
  noteChange(edited, { from: prompted, places: new Set([50]) });
  const afterPrompt = turnsOf(prompted, turnsOf(appended, next));
  expect(shape(turnsOf(edited, afterPrompt))).toEqual(shape(turnsOf(edited)));
  // The head of a turn replaced by a message that no longer starts one joins the turn before it.
  const headless = edited.with(51, message("m51", "assistant"));
  noteChange(headless, { from: edited, places: new Set([51]) });
  expect(shape(turnsOf(headless, turnsOf(edited, afterPrompt)))).toEqual(shape(turnsOf(headless)));
});
