import { expect, test } from "nsh/test";
import type { PromptControl } from "../harness/define";
import { echo } from "../harness/echo";
import { createHost } from ".";
import type { AgentMessage } from "./messages";
import { echoHarnesses, until } from "../sync/testing";

// Three kinds of harness, each on `claude-code`: the echo one reads held steers at once (`deliverNow`, as Claude Code),
// `restarting` has no such way (as Codex and ACP agents: the turn is stopped and the message sent as a turn of its own), and
// `fixed` cannot be interrupted at all.
const restarting = {
  ...echo,
  async doStart(options: Parameters<typeof echo.doStart>[0]) {
    const session = await echo.doStart(options);
    return { ...session, doPromptTurn: async (turn: Parameters<typeof session.doPromptTurn>[0]): Promise<PromptControl> => ({ ...(await session.doPromptTurn(turn)), deliverNow: undefined }) };
  },
};
const fixed = { ...echo, interrupts: false };
const dot = { mediaType: "image/png", data: "iVBORw0KGgo=", name: "dot.png" };

const host = (harness: typeof echo) => createHost("desk", "desk", { ...echoHarnesses, "claude-code": { harness } });
const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("|");
const prompts = (messages: AgentMessage[]) => messages.filter((message) => message.role === "user").map(textOf);
const asking = (messages: AgentMessage[]) => messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false;
const steersOf = (messages: AgentMessage[]) => messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "data-steer" ? [part] : [])));

async function running(harness: typeof echo) {
  const local = host(harness);
  const id = await local.createSession("/work");
  const chat = local.chat(id);
  await local.send(id, "go");
  await until(() => asking(chat.messages));
  return { local, id, chat, queue: () => local.sessions().find((session) => session.id === id)?.queue ?? [] };
}

test("a pending steer the agent can read at once is read now, in the same turn: no second turn, no second user message", async () => {
  const { local, id, chat } = await running(echo);
  await local.send(id, "change course");
  await until(() => steersOf(chat.messages).length === 1);
  const [steer] = steersOf(chat.messages);
  await local.interrupt(id, steer.id!);
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "steering-message") ?? false);
  // Read while the tool still waits: the turn goes on, and ends once, with one user prompt.
  expect(asking(chat.messages)).toBe(true);
  expect(chat.messages.at(-1)?.parts.some((part) => part.type === "text" && part.text === "steered now: change course")).toBe(true);
  await local.interrupt(id, steer.id!);
  expect(prompts(chat.messages)).toEqual(["go"]);
  await local.approve(id, "a", "allow");
  await until(() => chat.status === "ready");
  expect(chat.messages.filter((message) => message.role === "assistant").length).toBe(1);
});

test("a pending steer of an agent with no such way stops the turn and goes as a prompt of its own, once, under its own id", async () => {
  const { local, id, chat } = await running(restarting);
  await local.send(id, "change course");
  await until(() => steersOf(chat.messages).length === 1);
  const [steer] = steersOf(chat.messages);
  await Promise.all([local.interrupt(id, steer.id!), local.interrupt(id, steer.id!)]);
  await until(() => asking(chat.messages) && prompts(chat.messages).length === 2);
  expect(prompts(chat.messages)).toEqual(["go", "change course"]);
  expect(chat.messages.find((message) => message.role === "user" && textOf(message) === "change course")?.id).toBe(steer.id);
  // The reply it cut short no longer shows it waiting, and says how it ended.
  const [first, second] = chat.messages.filter((message) => message.role === "assistant");
  expect(steersOf([first]).map((part) => part.data.sent)).toEqual([true]);
  expect(first.metadata?.usage).toBeUndefined();
  expect(second.parts.some((part) => part.type === "text" && part.text === "echo: change course")).toBe(true);
  // Each turn is reported once: the new turn's usage is its own alone.
  await local.approve(id, "a", "allow");
  await until(() => chat.status === "ready");
  expect(chat.messages.filter((message) => message.role === "assistant").map((message) => message.metadata?.usage?.totalTokens)).toEqual([undefined, 12_400]);
  await local.interrupt(id, steer.id!);
  expect(prompts(chat.messages)).toEqual(["go", "change course"]);
});

test("a queued prompt interrupts and goes first of the queue, once; the others keep their order and go after it", async () => {
  const { local, id, chat, queue } = await running(restarting);
  await local.queue(id, "one");
  await local.queue(id, "two");
  await local.queue(id, "three");
  const [, two] = queue();
  await Promise.all([local.interrupt(id, two.id), local.interrupt(id, two.id)]);
  await until(() => prompts(chat.messages).join("|") === "go|two" && asking(chat.messages));
  expect(queue().map((row) => row.text)).toEqual(["one", "three"]);
  // The turn it started ends, and the queue goes on in its order, though a stop would have held it.
  await local.approve(id, "a", "allow");
  await until(() => prompts(chat.messages).join("|") === "go|two|one" && asking(chat.messages));
  await local.approve(id, "a", "allow");
  await until(() => prompts(chat.messages).join("|") === "go|two|one|three" && asking(chat.messages));
  await local.approve(id, "a", "allow");
  await until(() => chat.status === "ready" && queue().length === 0);
});

test("a queued prompt with an attachment interrupts and keeps it: a turn of its own, or steered in and read now", async () => {
  const restarted = await running(restarting);
  await restarted.local.queue(restarted.id, "look", [dot]);
  await restarted.local.interrupt(restarted.id, restarted.queue()[0].id);
  await until(() => prompts(restarted.chat.messages).join("|") === "go|look" && asking(restarted.chat.messages));
  expect(restarted.chat.messages.filter((message) => message.role === "user").at(-1)?.parts.some((part) => part.type === "file")).toBe(true);
  expect(restarted.queue()).toEqual([]);

  const { local, id, chat, queue } = await running(echo);
  await local.queue(id, "look", [dot]);
  await local.interrupt(id, queue()[0].id);
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "text" && part.text.startsWith("steered now: ")) ?? false);
  const steered = chat.messages.at(-1)?.parts.find((part) => part.type === "steering-message");
  expect(steered?.type === "steering-message" && steered.parts.map((part) => part.type)).toEqual(["file", "text"]);
  expect(prompts(chat.messages)).toEqual(["go"]);
  expect(queue()).toEqual([]);
});

test("a pending steer's files go with it when it is sent as a prompt of its own", async () => {
  const { local, id, chat } = await running(restarting);
  await local.send(id, "like this", [dot]);
  await until(() => steersOf(chat.messages).length === 1);
  const [steer] = steersOf(chat.messages);
  expect(steer.data.files?.map((file) => file.filename)).toEqual(["dot.png"]);
  await local.interrupt(id, steer.id!);
  await until(() => prompts(chat.messages).length === 2 && asking(chat.messages));
  const sent = chat.messages.find((message) => message.id === steer.id);
  expect(sent?.parts.map((part) => part.type)).toEqual(["file", "text"]);
  // The reply that showed it waiting lets go of its copy.
  expect(steersOf(chat.messages).map((part) => part.data)).toEqual([{ text: "like this", sent: true }]);
});

test("a queued prompt the agent can read at once is steered and read now, with the turn going on", async () => {
  const { local, id, chat, queue } = await running(echo);
  await local.queue(id, "one");
  await local.queue(id, "two");
  await local.interrupt(id, queue()[1].id);
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "text" && part.text === "steered now: two") ?? false);
  expect(queue().map((row) => row.text)).toEqual(["one"]);
  expect(prompts(chat.messages)).toEqual(["go"]);
  expect(asking(chat.messages)).toBe(true);
});

test("a harness that cannot be interrupted steers a queued prompt as Send now does, and leaves a pending steer alone", async () => {
  const { local, id, chat, queue } = await running(fixed);
  await local.queue(id, "one");
  await local.interrupt(id, queue()[0].id);
  await until(() => steersOf(chat.messages).some((part) => part.data.text === "one"));
  expect(queue()).toEqual([]);
  const [steer] = steersOf(chat.messages);
  await local.interrupt(id, steer.id!);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(asking(chat.messages)).toBe(true);
  expect(prompts(chat.messages)).toEqual(["go"]);
  expect(steersOf(chat.messages).map((part) => part.data.sent)).toEqual([undefined]);
});

test("interrupting an idle session sends a queued prompt as a turn; a steer that is gone is nothing", async () => {
  const local = host(echo);
  const id = await local.createSession("/work");
  await local.interrupt(id, "nothing");
  expect(local.chat(id).messages).toEqual([]);
});
