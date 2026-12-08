import { expect, test } from "nsh/test";
import { createHost } from "../host";
import type { AgentMessage } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);
const questionsIn = (messages: readonly AgentMessage[]) =>
  messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "data-question" ? [{ id: part.id ?? "", ...part.data }] : [])));

async function paired() {
  const host = createHost("desk", "desk", echoHarnesses);
  const pair = async () => {
    const [here, there] = loopback();
    serve(host, here, admit);
    return connect(there, "424242");
  };
  const first = await pair();
  const second = await pair();
  await first.addWorkspace("/work");
  const id = await first.createSession("/work");
  await until(() => second.sessions().some((session) => session.id === id));
  return { host, first, second, id };
}

test("a question is mirrored to every paired device, and the first accepted answer wins", async () => {
  const { host, first, second, id } = await paired();
  const one = first.chat(id);
  const two = second.chat(id);
  await first.send(id, "/ask");
  await until(() => questionsIn(one.messages).length === 1 && questionsIn(two.messages).length === 1);
  const request = () => questionsIn(two.messages)[0];
  expect(request()).toMatchObject({ status: "pending", questions: [{ id: "approach" }, { id: "checks" }, { id: "branch" }] });
  await until(() => second.sessions().find((session) => session.id === id)?.waiting === true);

  // A device whose answer does not fit is refused by the host, with its reason, and the question stays open.
  await expect(second.answerQuestion(id, request().id, { answers: { approach: "Refactor first" } })).rejects.toThrow('"Branch" needs an answer');
  expect(questionsIn(host.chat(id).messages)[0].status).toBe("pending");

  await second.answerQuestion(id, request().id, { answers: { approach: "Refactor first", branch: "feat/mirror" } });
  await first.answerQuestion(id, request().id, { answers: { approach: "Add the feature", branch: "late" } });
  await until(() => one.status === "ready" && two.status === "ready" && questionsIn(one.messages)[0].status === "answered");
  for (const messages of [one.messages, two.messages, host.chat(id).messages]) {
    expect(questionsIn(messages)[0]).toMatchObject({ status: "answered", answers: { approach: "Refactor first", branch: "feat/mirror" } });
  }
  await until(() => first.sessions().find((session) => session.id === id)?.waiting === false);
});

test("a device that joins while a question waits sees it and can answer; a stopped turn cancels it everywhere", async () => {
  const { first, second, id } = await paired();
  await first.send(id, "/ask text");
  await until(() => questionsIn(first.chat(id).messages).length === 1);
  // The second device opens the chat only now: its replay holds the pending question.
  const late = second.chat(id);
  await until(() => questionsIn(late.messages).length === 1);
  expect(questionsIn(late.messages)[0].status).toBe("pending");
  await second.stop(id);
  await until(() => questionsIn(late.messages)[0].status === "cancelled" && questionsIn(first.chat(id).messages)[0].status === "cancelled");
});

test("a question from a background agent reaches a paired device with no turn open, and is answered there", async () => {
  const { first, second, id } = await paired();
  const one = first.chat(id);
  const two = second.chat(id);
  await first.send(id, "/background ask quiet");
  await until(() => one.status === "ready" && questionsIn(two.messages).length === 1);
  expect(questionsIn(two.messages)[0].status).toBe("pending");
  await second.answerQuestion(id, questionsIn(two.messages)[0].id, { answers: { approach: "Refactor first" } });
  await until(() => questionsIn(one.messages)[0]?.status === "answered" && questionsIn(two.messages)[0]?.status === "answered");
});
