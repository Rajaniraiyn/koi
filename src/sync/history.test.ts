import { generateId } from "ai";
import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import { createHost, type SessionInfo } from "../host";
import type { AgentMessage } from "../host/messages";
import { sessionStore } from "../host/session-store";
import { deferred } from "../lib/deferred";
import { sleep } from "../lib/sleep";
import { connect } from "./connect";
import { loopback } from "./loopback";
import { answer } from "./rpc";
import { protocolVersion } from "./protocol";
import { serve } from "./serve";
import { echoHarnesses, until } from "./testing";

test("pairing loads session summaries first and fetches older messages on demand", async () => {
  const scope = `paired-history-${generateId()}`;
  const store = sessionStore(scope, SessionStore.inMemory());
  const session: SessionInfo = {
    id: "thread", workspace: "/work", title: "Stored thread", agent: "codex", permissionMode: "default",
    status: "ready", waiting: false, updated: 1, queue: [],
  };
  const transcript: AgentMessage[] = Array.from({ length: 52 }, (_, index) => ({
    id: `message-${index}`, role: index % 2 === 0 ? "user" : "assistant", parts: [{ type: "text", text: `Message ${index}` }],
    ...(index === 51 && { metadata: { completedAt: 10 * 86_400_000, harness: "codex", reportedModel: "test-model", usage: { inputTokens: 10, outputTokens: 5 } } }),
  }));
  await store.save(session, undefined, undefined, undefined, transcript);
  const reads: (number | undefined)[] = [];
  const host = createHost(scope, "desk", echoHarnesses, undefined, {
    ...store,
    page(id, before) {
      expect(id).toBe(session.id);
      reads.push(before);
      return store.page(id, before);
    },
  });
  const [here, there] = loopback();
  serve(host, here, () => "token");
  const remote = await connect(there, "token");
  try {
    expect(remote.sessions().map((session) => session.id)).toEqual(["thread"]);
    expect(reads).toEqual([]);
    const prompts = await remote.prompts?.("thread");
    expect(prompts?.rows[0]?.id).toBe("message-50");
    expect(await remote.prompt?.("thread", "message-0")).toBe("Message 0");
    expect((await remote.usage?.("thread"))?.total.totalTokens).toBe(15);
    expect((await remote.usageOverview?.({ fromDay: 10, toDay: 11, harness: "codex", model: "test-model" }))?.days)
      .toMatchObject([{ day: 10, total: { totalTokens: 15 } }]);
    expect((await remote.usageOverview?.({ fromDay: 10, toDay: 11, harness: "claude-code" }))?.total.messages).toBe(0);
    expect(reads).toEqual([]);
    const chat = remote.chat("thread");
    await until(() => remote.historyBefore?.("thread") !== undefined);
    const before = remote.historyBefore?.("thread");
    expect(before).toBe(4);
    expect(reads).toEqual([undefined]);
    expect(chat.messages.map((message) => message.id)).toEqual(transcript.slice(4).map(({ id }) => id));
    const older = await remote.history?.("thread", before);
    expect(older?.messages.map(({ id }) => id)).toEqual(transcript.slice(0, 4).map(({ id }) => id));
    expect(older?.before).toBeUndefined();
    expect(chat.messages.length).toBe(48);
    expect(reads).toEqual([undefined, 4]);
  } finally {
    remote.close();
  }
});

test("a host without the optional capabilities mirrors its history with no page cursor", async () => {
  const [here, there] = loopback();
  const messages: AgentMessage[] = [{ id: "first", role: "user", parts: [{ type: "text", text: "Legacy prompt" }] }];
  answer(here, {
    async hello() { return { id: "legacy", name: "desk", home: "/", token: "token", protocol: protocolVersion, seq: 0, workspaces: [], sessions: [] }; },
    async resume() { return { messages, streaming: false, queue: [] }; },
  }, { hello: true, resume: true });
  const remote = await connect(there, "token");
  try {
    const chat = remote.chat("thread");
    await until(() => chat.messages.length === 1);
    expect(chat.messages).toEqual(messages);
    expect(remote.historyBefore?.("thread")).toBeUndefined();
    expect(await remote.history?.("thread")).toEqual({ messages: [] });
    expect(remote.prompts).toBeUndefined();
    expect(remote.usage).toBeUndefined();
    expect(remote.usageOverview).toBeUndefined();
  } finally {
    remote.close();
  }
});

test("a turn starting during the first history read supersedes that snapshot", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const session = await host.createSession("/work");
  const firstResult = deferred<void>();
  let reads = 0;
  const [here, there] = loopback();
  serve({ ...host, async resume(id) {
    const snapshot = await host.resume(id);
    if (++reads === 1) await firstResult.promise;
    return snapshot;
  } }, here, () => "token");
  const remote = await connect(there, "token");
  try {
    const chat = remote.chat(session);
    await until(() => reads === 1);
    await host.send(session, "/exit");
    await until(() => chat.messages.length === 2 && chat.status === "ready");
    firstResult.resolve();
    await sleep(10);
    expect(chat.messages).toEqual(host.chat(session).messages);
  } finally {
    firstResult.resolve();
    remote.close();
  }
});

test("the last paired chat view releases the host subscription and reopens fresh", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const session = await host.createSession("/work");
  let pins = 0;
  let reads = 0;
  const [here, there] = loopback();
  serve({ ...host, retainChat() {
    pins++;
    return () => { pins--; };
  }, async resume(id) {
    reads++;
    return host.resume(id);
  } }, here, () => "token");
  const remote = await connect(there, "token", { warm: 0 });
  try {
    const releaseOne = remote.retainChat(session);
    const releaseTwo = remote.retainChat(session);
    const initial = remote.chat(session);
    await until(() => reads === 1 && pins === 1);
    releaseOne();
    await sleep(0);
    expect(remote.chat(session)).toBe(initial);
    expect(pins).toBe(1);

    await host.send(session, "hi");
    await until(() => initial.messages.at(-1)?.parts.some((part) => "state" in part && part.state === "approval-requested") ?? false);
    const liveReads = reads;

    releaseTwo();
    releaseTwo();
    await until(() => pins === 0);
    expect(host.chat(session).status).toBe("streaming");
    await host.approve(session, "a", "allow");
    await until(() => host.chat(session).status === "ready");
    await host.send(session, "/exit");
    await until(() => host.chat(session).messages.length === 4 && host.chat(session).status === "ready");
    expect(reads).toBe(liveReads);

    const releaseReopened = remote.retainChat(session);
    const reopened = remote.chat(session);
    expect(reopened === initial).toBe(false);
    await until(() => reopened.messages.length === 4 && pins === 1);
    releaseReopened();
    await until(() => pins === 0);
  } finally {
    remote.close();
  }
});

test("releasing a paired chat during resume ignores the late result", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const session = await host.createSession("/work");
  const held = deferred<void>();
  const late = deferred<void>();
  let reads = 0;
  let pins = 0;
  const [here, there] = loopback();
  serve({ ...host, retainChat() {
    pins++;
    return () => { pins--; };
  }, async resume(id) {
    const snapshot = await host.resume(id);
    if (++reads === 1) {
      await held.promise;
      late.resolve();
      return { ...snapshot, messages: [{ id: "stale", role: "user", parts: [] }] };
    }
    return snapshot;
  } }, here, () => "token");
  const remote = await connect(there, "token", { warm: 0 });
  try {
    const release = remote.retainChat(session);
    const abandoned = remote.chat(session);
    await until(() => reads === 1 && pins === 1);
    release();
    await until(() => pins === 0);

    await host.send(session, "/exit");
    await until(() => host.chat(session).messages.length === 2 && host.chat(session).status === "ready");
    const releaseReopened = remote.retainChat(session);
    const reopened = remote.chat(session);
    await until(() => reopened.messages.length === 2 && pins === 1);
    held.resolve();
    await late.promise;
    await sleep(0);
    expect(abandoned.messages).toEqual([]);
    expect(reopened.messages).toEqual(host.chat(session).messages);
    expect(pins).toBe(1);
    releaseReopened();
  } finally {
    held.resolve();
    remote.close();
  }
});

test("a paired chat read without a lease is let go once unread for a while, and read again it is followed afresh", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const session = await host.createSession("/work");
  let pins = 0;
  const [here, there] = loopback();
  serve({ ...host, retainChat() {
    pins++;
    return () => { pins--; };
  } }, here, () => "token");
  const remote = await connect(there, "token", { idleChat: 40, warm: 0 });
  try {
    // A momentary read follows the session, then stops once nothing reads it.
    const read = remote.chat(session);
    await until(() => pins === 1);
    await until(() => pins === 0);
    // Read again, it is a fresh chat, followed again.
    const again = remote.chat(session);
    expect(again === read).toBe(false);
    await until(() => pins === 1);
    // Leased, it stays however long it goes unread.
    const release = remote.retainChat(session);
    await sleep(120);
    expect(pins).toBe(1);
    expect(remote.chat(session)).toBe(again);
    release();
    await until(() => pins === 0);
  } finally {
    remote.close();
  }
});
