import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { wakeOf } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";

const admit: Admit = (secret) => (secret === "424242" ? "token" : undefined);

test("a mirror that opens while the agent's wake reply is still to come receives its marker", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  await host.send(id, "/background 2");
  await until(() => host.chat(id).status === "ready" && host.chat(id).messages.length === 2);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  await until(() => remote.sessions().some((session) => session.id === id));
  const chat = remote.chat(id);
  await until(() => chat.messages.length === 4 && chat.status === "ready");
  expect(chat.messages.slice(2).map((message) => wakeOf(message)?.runs.map(({ toolCallId }) => toolCallId))).toEqual([["bg1"], ["bg2"]]);
  expect(chat.messages.slice(2).every((message) => message.parts[0]?.type === "data-wake")).toBe(true);
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});

test("a mirror that sent the prompt follows each wake reply live, marker first", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  await remote.addWorkspace("/work");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "/background 2 together");
  await until(() => chat.messages.length === 3 && chat.status === "ready");
  expect(wakeOf(chat.messages[2])).toMatchObject({ cause: "subagent", runs: [{ toolCallId: "bg1" }, { toolCallId: "bg2" }] });
  expect(chat.messages[2].parts[0]?.type).toBe("data-wake");
  expect(JSON.stringify(chat.messages)).toBe(JSON.stringify(host.chat(id).messages));
});
