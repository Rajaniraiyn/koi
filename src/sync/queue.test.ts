import { expect, test } from "nsh/test";
import { claudeCodeTools } from "../harness/claude-tools";
import { defineHarness, finishTurn, noHostTools, startTurn } from "../harness/define";
import { echoCommands } from "../harness/echo";
import { createHost } from "../host";
import type { AgentMessage } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" ? "token" : undefined);
const prompts = (messages: AgentMessage[]) => messages.filter((message) => message.role === "user").map((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""));

async function paired() {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  return { host, remote, id };
}

test("a device queues prompts on the host, edits, reorders and removes them, and the queue goes once the turn ends", async () => {
  const { host, remote, id } = await paired();
  const chat = remote.chat(id);
  const queue = () => remote.sessions().find((session) => session.id === id)?.queue ?? [];
  await remote.send(id, "first");
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false);
  await remote.queue(id, "second");
  await remote.queue(id, "third");
  await remote.queue(id, "fourth");
  await until(() => queue().length === 3);
  const [second, third, fourth] = queue();
  await remote.editQueued(id, third.id, "third, edited");
  await remote.moveQueued(id, fourth.id, 0);
  await remote.unqueue(id, second.id);
  await until(() => queue().map((each) => each.text).join("|") === "fourth|third, edited");
  // The host keeps it: its own list says the same.
  expect(host.sessions()[0].queue.map((each) => each.text)).toEqual(["fourth", "third, edited"]);

  // The turn ends: the first queued prompt goes as a turn of its own, the next waits for that one.
  await remote.approve(id, "a", true);
  await until(() => prompts(chat.messages).join("|") === "first|fourth");
  expect(queue().map((each) => each.text)).toEqual(["third, edited"]);
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false);
  await remote.approve(id, "a", true);
  await until(() => prompts(chat.messages).join("|") === "first|fourth|third, edited");
  await until(() => queue().length === 0);
});

test("a stopped turn holds the queue until the user sends from it; Send now steers a running turn", async () => {
  const { remote, id } = await paired();
  const chat = remote.chat(id);
  const queue = () => remote.sessions().find((session) => session.id === id)?.queue ?? [];
  const asking = () => chat.messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false;
  await remote.send(id, "first");
  await until(asking);
  await remote.queue(id, "later");
  await remote.queue(id, "steer this");
  await until(() => queue().length === 2);
  // Send now while it runs: into the turn, as a steer.
  await remote.unqueue(id, queue()[1].id, true);
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "data-steer" && part.data.text === "steer this") ?? false);
  expect(queue().map((each) => each.text)).toEqual(["later"]);

  await remote.stop(id);
  await until(() => chat.status === "ready");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(prompts(chat.messages)).toEqual(["first"]);
  expect(queue().map((each) => each.text)).toEqual(["later"]);
  // Idle, Send starts its turn.
  await remote.unqueue(id, queue()[0].id, true);
  await until(() => prompts(chat.messages).join("|") === "first|later");
});

test("queuing with no turn running sends at once, images and all", async () => {
  const { remote, id } = await paired();
  const chat = remote.chat(id);
  const image = { mediaType: "image/png", data: "iVBORw0KGgo=", name: "dot.png" };
  await remote.queue(id, "look", [image]);
  await until(() => prompts(chat.messages).join("|") === "look");
  expect(chat.messages[0].parts.some((part) => part.type === "file" && part.filename === "dot.png")).toBe(true);
  expect(remote.sessions()[0].queue).toEqual([]);
});

test("a steer to an agent that reads nothing mid-turn is queued, files and all, with why", async () => {
  // A turn that ends when told, and takes no message mid-turn (no `submitUserMessage`).
  let end = () => {};
  const deaf = defineHarness("deaf", () => ({
    async promptTurn(options) {
      startTurn(options, "deaf");
      const done = new Promise<void>((resolve) => (end = () => (finishTurn(options.emit, { unified: "stop", raw: "stop" }), resolve())));
      return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }), { builtinTools: { bash: claudeCodeTools.bash } });
  const host = createHost("desk", "desk", { "claude-code": { harness: deaf }, codex: { harness: deaf } });
  const id = await host.createSession("/work");
  await host.send(id, "first");
  await until(() => host.chat(id).status === "streaming" || host.chat(id).status === "submitted");
  await host.send(id, "also", [{ mediaType: "image/png", data: "iVBORw0KGgo=", name: "dot.png" }]);
  const queued = host.sessions()[0].queue;
  expect(queued.map((each) => [each.text, each.images])).toEqual([["also", 1]]);
  expect(queued[0].note).toBe("Claude Code reads no messages mid-turn: this goes once it finishes");
  end();
  await until(() => prompts(host.chat(id).messages).join("|") === "first|also");
  expect(host.chat(id).messages.findLast((message) => message.role === "user")?.parts.some((part) => part.type === "file" && part.filename === "dot.png")).toBe(true);
});

test("a device lists the session's slash commands, from its agent", async () => {
  const { remote, id } = await paired();
  expect(await remote.slashCommands("claude-code", "/work")).toEqual(echoCommands);
});
