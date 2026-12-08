import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { adapterTurn, isQuestionEvent, questioner } from "./define";
import { answerText, checkAnswers, publicAnswers, type Question } from "./question";

const base: Question = { id: "q", header: "Q", question: "Which?", options: [{ label: "A" }, { label: "B" }], multiSelect: false, allowCustom: false, required: true };
const text: Question = { id: "t", header: "T", question: "Say", options: [], multiSelect: false, allowCustom: true, required: false };

test("answers are checked against their questions: kinds, options, custom text, required ones", () => {
  const questions = [base, { ...base, id: "m", header: "M", multiSelect: true, required: false, allowCustom: true, minSelections: 2 }, text];
  expect(checkAnswers(questions, { q: " A ", m: ["x", "y", "x"], t: " hi " })).toEqual({ answers: { q: "A", m: ["x", "y"], t: "hi" } });
  expect(checkAnswers(questions, { q: "B" })).toEqual({ answers: { q: "B" } });
  expect(checkAnswers(questions, { q: ["A"] })).toEqual({ answers: { q: "A" } });
  expect(checkAnswers(questions, { q: "C" })).toEqual({ error: '"Q" is not one of its options' });
  expect(checkAnswers(questions, {})).toEqual({ error: '"Q" needs an answer' });
  expect(checkAnswers(questions, { q: "A", t: "  " })).toEqual({ answers: { q: "A" } });
  expect(checkAnswers(questions, { q: ["A", "B"] })).toEqual({ error: '"Q" takes one answer' });
  expect(checkAnswers(questions, { q: "A", m: ["x"] })).toEqual({ error: '"M" needs at least 2 choices' });
  expect(checkAnswers(questions, { q: "A", nope: "x" })).toEqual({ error: 'No question "nope"' });
  expect(checkAnswers([{ ...base, maxSelections: 1, multiSelect: true }], { q: ["A", "B"] })).toEqual({ error: '"Q" takes at most 1 choices' });
});

test("a secret question's answer stays off the transcript, and an answer reads as one line", () => {
  expect(publicAnswers([base, { ...text, secret: true }], { q: "A", t: "hunter2" })).toEqual({ q: "A" });
  expect(answerText(["A", "B"])).toBe("A, B");
  expect(answerText("A")).toBe("A");
  expect(answerText(undefined)).toBe("");
});

test("an agent's ask waits for the host's reply; where no one takes it, or it ends, it is cancelled", async () => {
  const sent: HarnessV1StreamPart[] = [];
  let taking = true;
  const { ask, cancelAll } = questioner((part) => (taking && sent.push(part), taking));
  const first = ask([base], { parent: "run1" });
  const event = sent.map((part) => (part.type === "raw" && isQuestionEvent(part.rawValue) ? part.rawValue : undefined))[0];
  expect(event).toMatchObject({ parent: "run1", questions: [base] });
  event?.reply({ answers: { q: "A" } });
  event?.reply({ cancelled: true });
  expect(await first).toEqual({ answers: { q: "A" } });

  const aborted = new AbortController();
  const waiting = ask([base], { signal: aborted.signal });
  aborted.abort();
  expect(await waiting).toEqual({ cancelled: true });
  expect(await ask([base], { signal: aborted.signal })).toEqual({ cancelled: true });

  const open = ask([base]);
  cancelAll();
  expect(await open).toEqual({ cancelled: true });
  taking = false;
  expect(await ask([base])).toEqual({ cancelled: true });
});

test("a turn's question is cancelled when the turn ends, however it ends", async () => {
  const parts: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const turn = adapterTurn({ emit: (part) => void parts.push(part), abortSignal: stop.signal });
  const waiting = turn.ask([base]);
  expect(parts.some((part) => part.type === "raw")).toBe(true);
  stop.abort();
  expect(await waiting).toEqual({ cancelled: true });
  expect(await turn.ask([base])).toEqual({ cancelled: true });
  expect(parts.filter((part) => part.type === "raw")).toHaveLength(1);
});
