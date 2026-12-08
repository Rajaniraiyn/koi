import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { echoHarnesses, until } from "../sync/testing";
import { createHost } from ".";
import type { QuestionState } from "../harness/question";
import type { AgentMessage } from "./messages";
import { subagentRun } from "./messages";
import { sessionStore } from "./session-store";

const questionsIn = (messages: readonly AgentMessage[]) =>
  messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "data-question" ? [{ id: part.id ?? "", ...part.data }] : [])));
const textOf = (message?: AgentMessage) => message?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("|");

async function asking(prompt: string) {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, prompt);
  await until(() => questionsIn(chat.messages).length === 1);
  return { host, id, chat, request: () => questionsIn(chat.messages)[0] };
}

test("an agent's question is a pending part of the reply, answered once and read-only after", async () => {
  const { host, id, chat, request } = await asking("/ask");
  expect(request().status).toBe("pending");
  expect(request().questions.map((question) => question.id)).toEqual(["approach", "checks", "branch"]);
  await until(() => host.sessions().find((each) => each.id === id)?.waiting === true);

  // An answer that does not fit changes nothing: a required question is missing, a choice is not an option.
  await expect(host.answerQuestion(id, request().id, { answers: { approach: "Refactor first" } })).rejects.toThrow('"Branch" needs an answer');
  await expect(host.answerQuestion(id, request().id, { answers: { approach: "Refactor first", branch: "x", checks: ["Docs"] } })).rejects.toThrow("not one of its options");
  expect(request().status).toBe("pending");

  await host.answerQuestion(id, request().id, { answers: { approach: "Something else", checks: ["Types", "Tests"], branch: "  feat/ask  " } });
  await until(() => chat.status === "ready");
  expect(request()).toMatchObject({ status: "answered", answers: { approach: "Something else", checks: ["Types", "Tests"], branch: "feat/ask" } });
  expect(textOf(chat.messages.at(-1))).toBe("I need a few answers first.|Got it. Approach: Something else; Checks: Types, Tests; Branch: feat/ask");
  await until(() => host.sessions().find((each) => each.id === id)?.waiting === false);

  // The first accepted answer won: a later one, or a cancel, changes nothing.
  await host.answerQuestion(id, request().id, { answers: { approach: "Refactor first", branch: "other" } });
  await host.answerQuestion(id, request().id, { cancelled: true });
  expect(request()).toMatchObject({ status: "answered", answers: { branch: "feat/ask" } });
});

test("a question the user skips ends cancelled, and the agent goes on", async () => {
  const { host, id, chat, request } = await asking("/ask choice");
  await host.answerQuestion(id, request().id, { cancelled: true });
  await until(() => chat.status === "ready");
  expect(request().status).toBe("cancelled");
  expect(textOf(chat.messages.at(-1))).toContain("Skipped");
});

test("stopping the turn cancels what it asked", async () => {
  const { host, id, chat, request } = await asking("/ask text");
  await host.stop(id);
  await until(() => chat.status === "ready" && request().status === "cancelled");
  await until(() => host.sessions().find((each) => each.id === id)?.waiting === false);
  // Nothing waits any more: an answer to it is ignored.
  await host.answerQuestion(id, request().id, { answers: { branch: "late" } });
  expect(request().status).toBe("cancelled");
});

test("a secret answer reaches the agent and is kept off the transcript", async () => {
  const { host, id, chat, request } = await asking("/ask secret");
  await host.answerQuestion(id, request().id, { answers: { token: "hunter2" } });
  await until(() => chat.status === "ready");
  expect(request()).toMatchObject({ status: "answered", answers: {} });
  expect(JSON.stringify(chat.messages)).toContain("Token: hunter2");
  expect(JSON.stringify(request())).not.toContain("hunter2");
});

test("a background agent's question outlives the turn, is answered with no turn open, and its run goes on", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/background ask quiet");
  await until(() => chat.status === "ready" && questionsIn(chat.messages).length === 1);
  const request = () => questionsIn(chat.messages)[0];
  expect(request().status).toBe("pending");
  expect(subagentRun(chat.messages, "bg1")?.info).toMatchObject({ status: "running", background: true });
  // The question sits in the reply that holds the run, not in a turn of its own.
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant"]);

  await host.answerQuestion(id, request().id, { answers: { approach: "Add the feature" } });
  await until(() => subagentRun(chat.messages, "bg1")?.info?.status === "done");
  expect(request()).toMatchObject({ status: "answered", answers: { approach: "Add the feature" } });
  expect(subagentRun(chat.messages, "bg1")?.info?.result).toBe("Told: Approach: Add the feature");
});

test("a host that restarts finds no question waiting for an agent that is gone", async () => {
  const scope = "restart-asking";
  const store = sessionStore(scope, SessionStore.inMemory());
  const id = "left-asking";
  const data: QuestionState = {
    status: "pending",
    questions: [{ id: "q", header: "Q", question: "Which?", options: [{ label: "A" }], multiSelect: false, allowCustom: false, required: true }],
  };
  await store.save({ id, agent: "claude-code", workspace: "/work", updated: 1, title: "Ask", permissionMode: "default", status: "ready", waiting: false, queue: [] }, undefined, undefined, undefined, [
    { id: "u1", role: "user", parts: [{ type: "text", text: "ask" }] },
    { id: "a1", role: "assistant", parts: [{ type: "data-question", id: "r1", data }] },
  ]);
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  const release = host.retainChat(id);
  try {
    await host.ready;
    const chat = host.chat(id);
    await until(() => chat.messages.length === 2);
    expect(questionsIn(chat.messages)[0]?.status).toBe("cancelled");
  } finally {
    release();
  }
});
