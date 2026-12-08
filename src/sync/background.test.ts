import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { subagentRun } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" ? "token" : undefined);

test("a mirror follows a background run after its turn: the session's activity, the patched reply, and the agent's own turn", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  await host.send(id, "/background");
  await until(() => host.chat(id).status === "ready" && host.chat(id).messages.length === 2);

  // A mirror that opens while the run goes on: it starts from the host's snapshot, running.
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  await until(() => remote.sessions().some((session) => session.id === id));
  const chat = remote.chat(id);
  await until(() => chat.messages.length >= 2);
  expect(remote.sessions().find((session) => session.id === id)?.background).toBe(true);

  // The host's news reach it as they come, and its view ends up the host's.
  await until(() => subagentRun(chat.messages, "bg1")?.info?.status === "done");
  await until(() => remote.sessions().find((session) => session.id === id)?.background === false);
  await until(() => chat.messages.length === 3 && chat.status === "ready");
  expect(subagentRun(chat.messages, "bg1")?.steps.length).toBe(1);
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

test("a mirror that was watching when the turn ended follows the same", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  await remote.addWorkspace("/work");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "/background");
  await until(() => subagentRun(chat.messages, "bg1")?.info?.status === "done");
  await until(() => chat.messages.length === 3 && chat.status === "ready");
  expect(chat.messages.map((message) => message.role)).toEqual(["user", "assistant", "assistant"]);
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});
