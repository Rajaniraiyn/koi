import { expect, test } from "nsh/test";
import type { AgentMessage } from "../host/messages";
import { turnsOf } from "./turns";

const prompt = (id: string): AgentMessage => ({ id, role: "user", parts: [{ type: "text", text: id }] });
const reply = (id: string, text = ""): AgentMessage => ({ id, role: "assistant", parts: [{ type: "text", text }] });
const wake = (id: string, text = ""): AgentMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "data-wake", data: { cause: "subagent", runs: [{ toolCallId: `${id}-run`, name: "Audit", status: "done" }], at: 1 } }, { type: "text", text }],
});
const ids = (turns: ReturnType<typeof turnsOf>) => turns.map((turn) => [turn.key, turn.messages.map((each) => each.id)]);

test("an autonomous reply is a turn of its own, not the previous turn's", () => {
  expect(ids(turnsOf([prompt("a"), reply("b"), wake("c"), reply("d")]))).toEqual([["a", ["a", "b"]], ["c", ["c", "d"]]]);
});

test("three wake replies after one prompt are four turns", () => {
  expect(ids(turnsOf([prompt("a"), reply("b"), wake("c"), wake("d"), wake("e")]))).toEqual([["a", ["a", "b"]], ["c", ["c"]], ["d", ["d"]], ["e", ["e"]]]);
});

test("a wake turn that streams keeps its place and the turns before it", () => {
  const first = [prompt("a"), reply("b")];
  const before = turnsOf([...first, wake("c", "Aud")]);
  const grown = turnsOf([...first, before[1].messages[0], reply("d", "x")], before);
  expect(grown[0]).toBe(before[0]);
  expect(grown[1]).not.toBe(before[1]);
  expect(grown[1].key).toBe("c");
  // A wake that arrives after settled turns leaves them as they were.
  const next = turnsOf([...first, grown[1].messages[0], grown[1].messages[1], wake("e")], grown);
  expect(next[0]).toBe(before[0]);
  expect(next[1]).toBe(grown[1]);
  expect(next).toHaveLength(3);
});
