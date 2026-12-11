import { expect, test } from "nsh/test";
import { createHost } from "../host";
import type { AgentChunk } from "../host/messages";
import { connect } from ".";
import { listen } from "./pairing-server";
import { actionNames, type Event, noViews, protocolVersion, type Remote, remoteNames } from "./protocol";
import { caller } from "./rpc";
import { openChannel } from "./transports";
import { slowHarnesses } from "../harness/echo";
import { echoHarnesses, until } from "./testing";

const started = async (host = createHost("desk", "desk", echoHarnesses)) => {
  const server = listen(host, 0);
  await until(() => server.pairing() !== undefined);
  const { address, code } = server.pairing() ?? { address: "", code: "" };
  const port = address.split(":").pop();
  return { ...server, address, code, loopback: `ws://127.0.0.1:${port}` };
};

const refusal = (secret: string, url: string) =>
  openChannel(url)
    .then((channel) => connect(channel, secret))
    .then((host) => (host.close(), ""), (error: Error) => error.message);

test("a device pairs over the network, once per code, then reconnects with its token", async () => {
  const { pairing, address, code } = await started();
  const url = `ws://${address}`; // the network address: not this machine's loopback
  const remote = await connect(await openChannel(url), code);
  expect(pairing()?.code).not.toBe(code); // used up: a new one shows
  expect(await refusal(code, url)).toBe("Wrong or expired pairing code");
  (await connect(await openChannel(url), remote.token)).close();

  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "over the network");
  const tool = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => tool()?.state === "approval-requested");
  await remote.approve(id, "a", false);
  await until(() => chat.status === "ready" && tool()?.state === "output-denied");
  expect(chat.messages[1].parts.some((part) => part.type === "text" && part.text === "echo: over the network")).toBe(true);
  remote.close();
});

test("an oversized native WebSocket call is rejected before it reaches the host", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const { loopback, code } = await started(host);
  const remote = await connect(await openChannel(loopback), code);
  try {
    const id = await remote.createSession("/work");
    const failure = await remote.send(id, "x".repeat(8 * 1024 * 1024)).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: "RangeError", code: "ERR_OUT_OF_RANGE" });
    expect(host.chat(id).messages).toEqual([]);
    expect(await remote.createSession("/work")).toBeTruthy();
  } finally {
    remote.close();
  }
});

test("concurrent native replays deliver more than one outbox of chunks in order", async () => {
  const count = 1500;
  const host = createHost("desk", "desk", echoHarnesses);
  const { loopback, code } = await started({
    ...host,
    async resume() {
      let index = 0;
      return { messages: [], before: undefined, error: undefined, stream: new ReadableStream<AgentChunk>({
        pull(stream) {
          if (index === count) stream.close();
          // Each its own part, so none joins another in the stream's window: 1500 frames, more than the outbox holds.
          else stream.enqueue({ type: "text-delta", id: `text-${index}`, delta: String(index++) });
        },
      }) };
    },
  });
  const channel = await openChannel(loopback);
  const finished = Promise.withResolvers<void>();
  const frames = new Map([["one", [] as string[]], ["two", [] as string[]]]);
  let remaining = frames.size;
  channel.onClose(() => finished.reject(new Error("The socket closed before replay finished")));
  const { remote } = caller<Remote, Event>(channel, remoteNames, (event) => {
    if (event.event !== "stream") return;
    if (event.type === "end" && --remaining === 0) finished.resolve();
    if (event.type === "chunk" && event.chunk.type === "text-delta") frames.get(event.requestId)?.push(event.chunk.delta);
  }, () => "Lost the socket");
  try {
    await remote.hello(code, null, protocolVersion);
    await Promise.all([finished.promise, ...[...frames.keys()].map((id) => remote.resume(id, id, noViews))]);
    const expected = Array.from({ length: count }, (_, index) => String(index));
    for (const received of frames.values()) expect(received).toEqual(expected);
  } finally {
    channel.close();
  }
});

test("removeWorktree is declared as a host action", () => {
  expect(actionNames.removeWorktree).toBe(true);
});

test("this machine's own browser gets no pass: without a token it is refused like any device", async () => {
  const { address, loopback } = await started();
  expect(await refusal("", loopback)).toBe("Wrong or expired pairing code");
  expect(await refusal("", `ws://${address}`)).toBe("Wrong or expired pairing code");
});

test("this machine's browser pairs with the code, sees the next one, and reconnects with its token", async () => {
  const { pairing, loopback, code } = await started();
  const browser = await connect(await openChannel(loopback), code);
  expect(browser.pairing()?.code).toBe(pairing()?.code); // a new code, which it shows to pair phones
  expect(browser.pairing()?.code).not.toBe(code);
  browser.close();
  (await connect(await openChannel(loopback), browser.token)).close();
});

test("another Koi on this machine (or one over SSH, arriving on loopback) comes in with the launch's local secret, never from the network", async () => {
  const { address, loopback, secret, pairing, code } = await started();
  const here = await connect(await openChannel(loopback), secret);
  expect(here.token).toBe(secret); // nothing lasting: the next launch has another secret
  expect(pairing()?.code).toBe(code); // no code used up
  here.close();
  if (!address.startsWith("localhost")) expect(await refusal(secret, `ws://${address}`)).toBe("Wrong or expired pairing code");
});

test("guessing codes renews the code", async () => {
  const { pairing, loopback, code } = await started();
  for (let i = 0; i < 10; i++) await refusal(`guess${i}`, loopback);
  expect(pairing()?.code).not.toBe(code);
});

test("a device asking for another install is told so, with its secret unjudged: no wrong guess counted, the install's own refusal stands", async () => {
  const { pairing, loopback, code } = await started();
  const mine = await connect(await openChannel(loopback), code);
  mine.close();
  const asking = (secret: string, install: string) => openChannel(loopback).then((channel) => connect(channel, secret, { install })).then((host) => (host.close(), ""), (error: Error) => error.message);
  for (let i = 0; i < 10; i++) expect(await asking(`guess${i}`, "another-install")).toBe("Another Koi answered in its place");
  const next = pairing()?.code;
  expect(next).not.toBe(code); // the pairing renewed it, the asking did not
  expect(await asking("stale", mine.id)).toBe("Wrong or expired pairing code");
  expect(pairing()?.code).toBe(next);
  expect(await asking(mine.token, mine.id)).toBe("");
});

test("a device that reconnects mid-turn, and one that opens the session mid-turn, both end with the host's chat", async () => {
  const host = createHost("desk", "desk", slowHarnesses(60, 10));
  const { loopback, code } = await started(host);
  const browser = await connect(await openChannel(loopback), code);
  const id = await browser.createSession("/work");
  const chat = browser.chat(id);
  await browser.send(id, "go");
  const streamed = (count: number) => () => (host.chat(id).messages.at(-1)?.parts.some((part) => part.type === "text" && part.text.includes(`w${count} `)) ?? false);
  await until(streamed(5));
  browser.close();
  await until(() => !browser.connected());
  await until(streamed(15));
  await browser.reconnect(await openChannel(loopback));
  const phone = await connect(await openChannel(loopback), browser.token);
  const opened = phone.chat(id);
  await until(() => host.chat(id).status === "ready" && chat.status === "ready" && opened.status === "ready");
  const final = JSON.stringify(host.chat(id).messages);
  await until(() => JSON.stringify(chat.messages) === final && JSON.stringify(opened.messages) === final);
  // The lists tell the session's end apart from its chat: under load, a moment later.
  await until(() => phone.sessions()[0]?.status === "ready");
  expect(phone.sessions()[0]).toMatchObject({ id, status: "ready" });
  browser.close();
  phone.close();
});
