import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { type Admit, connect } from ".";
import { linesChannel } from "./lines";
import { echoHarnesses, lineStream, until } from "./testing";

/** The far Koi admits its rendezvous secret, which changes when it relaunches, from its own machine only. */
const rendezvous = { secret: "first" };
const admit: Admit = (secret, local) => (local && secret === rendezvous.secret ? secret : undefined);

test("a mirror over a line stream greets koi-lan in line mode, drives a chat, and reconnects over a new stream", async () => {
  const host = createHost("this", "far", echoHarnesses);
  const first = lineStream(host, admit, "far-koi");
  const mirror = await connect(linesChannel(first.stream), rendezvous.secret);
  expect(first.greeting()).toBe("KOI/1");
  expect(mirror.id).toBe("far-koi"); // the install's id, not the in-process host's

  const id = await mirror.createSession("/work");
  const chat = mirror.chat(id);
  await mirror.send(id, "over ssh");
  const tool = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => tool()?.state === "approval-requested");
  await mirror.approve(id, "a", true);
  await until(() => chat.status === "ready" && tool()?.state === "output-available");
  expect(chat.messages[1].parts.some((part) => part.type === "text" && part.text === "echo: over ssh")).toBe(true);

  // The stream ends (ssh lost the machine): the mirror waits, then carries on over a new one, with the far Koi's new secret.
  first.exit();
  await until(() => mirror.connection() === "reconnecting");
  rendezvous.secret = "second";
  const second = lineStream(host, admit, "far-koi");
  await mirror.reconnect(linesChannel(second.stream), rendezvous.secret);
  expect(second.greeting()).toBe("KOI/1");
  expect(mirror.connection()).toBe("connected");
  await mirror.send(id, "again");
  await until(() => chat.messages.some((message) => message.parts.some((part) => part.type === "text" && part.text === "echo: again")));
  mirror.close();
});

test("a line stream that is not the same Koi is refused on reconnect, and closing a channel ends its stream", async () => {
  rendezvous.secret = "first";
  const mirror = await connect(linesChannel(lineStream(createHost("this", "far", echoHarnesses), admit, "far-koi").stream), "first");
  const other = lineStream(createHost("this", "other", echoHarnesses), admit, "other-koi");
  const failure = await mirror.reconnect(linesChannel(other.stream), "first").then(() => "", (error: Error) => error.message);
  expect(failure).toBe("Another Koi answered in its place");
  let ended = false;
  const channel = linesChannel(lineStream(createHost("this", "far", echoHarnesses), admit).stream);
  channel.onClose(() => (ended = true));
  channel.close();
  expect(ended).toBe(true);
  expect(() => channel.send("{}")).toThrow("The connection is closed");
  mirror.close();
});
