import { expect, test } from "nsh/test";
import type { PromptControl } from "../harness/define";
import { echo } from "../harness/echo";
import { createHost } from "../host";
import type { AgentMessage } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" ? "token" : undefined);
const prompts = (messages: AgentMessage[]) => messages.filter((message) => message.role === "user").map((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""));
const asking = (messages: AgentMessage[]) => messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false;
const steers = (messages: AgentMessage[]) => messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "data-steer" ? [part] : [])));

// A harness that has no way to read a steer at once: interrupting stops the turn and sends the message as a turn of its own.
const restarting = {
  ...echo,
  async doStart(options: Parameters<typeof echo.doStart>[0]) {
    const session = await echo.doStart(options);
    return { ...session, doPromptTurn: async (turn: Parameters<typeof session.doPromptTurn>[0]): Promise<PromptControl> => ({ ...(await session.doPromptTurn(turn)), deliverNow: undefined }) };
  },
};

async function paired(harness: typeof echo) {
  const host = createHost("desk", "desk", { ...echoHarnesses, "claude-code": { harness } });
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  await remote.send(id, "go");
  const chat = remote.chat(id);
  await until(() => asking(chat.messages));
  return { remote, id, chat, queue: () => remote.sessions().find((session) => session.id === id)?.queue ?? [] };
}

test("a device interrupts and sends a pending steer on the host: the host starts the turn once, and the mirror shows the steer sent, not waiting", async () => {
  const { remote, id, chat } = await paired(restarting);
  await remote.send(id, "change course");
  await until(() => steers(chat.messages).length === 1);
  const [steer] = steers(chat.messages);
  await Promise.all([remote.interrupt(id, steer.id!), remote.interrupt(id, steer.id!)]);
  await until(() => prompts(chat.messages).join("|") === "go|change course" && asking(chat.messages));
  await until(() => steers(chat.messages).every((part) => part.data.sent));
  expect(prompts(chat.messages)).toEqual(["go", "change course"]);
});

test("a device interrupts and sends a queued prompt: it leaves the queue on every device and the rest of the queue goes on after it", async () => {
  const { remote, id, chat, queue } = await paired(restarting);
  await remote.queue(id, "one");
  await remote.queue(id, "two");
  await until(() => queue().length === 2);
  await remote.interrupt(id, queue()[1].id);
  await until(() => prompts(chat.messages).join("|") === "go|two" && asking(chat.messages));
  expect(queue().map((row) => row.text)).toEqual(["one"]);
  await remote.approve(id, "a", true);
  await until(() => prompts(chat.messages).join("|") === "go|two|one");
});
