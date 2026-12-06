import { expect, test } from "nsh/test";
import type { AgentMessage } from "../host/messages";
import { untaken } from "./segments";
import { sameTurns, turnsOf } from "./turns";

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

test("a steer the agent has not taken in is untaken, until a steering message answers it", () => {
  const steer = { type: "data-steer", id: "s1", data: { text: "Use bun" } };
  expect(untaken(message("m", "assistant", steer))).toEqual([{ key: "s1", text: "Use bun" }]);
  expect(untaken(message("m", "assistant", steer, { type: "steering-message", id: "s1", parts: [{ type: "text", text: "Use bun" }] }))).toEqual([]);
});
