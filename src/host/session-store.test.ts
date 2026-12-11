import { generateId } from "ai";
import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { createHost } from ".";
import { echoHarnesses, until } from "../sync/testing";
import { sessionStore } from "./session-store";

const guardedScope = () => `persistence-test-${generateId()}`;

test("a malformed transcript row rejects its page without shifting ordinals or exposing content", async () => {
  const scope = guardedScope();
  const database = SessionStore.inMemory();
  const store = sessionStore(scope, database);
  const session = { id: "tainted", workspace: "/work", updated: 1, payload: '{"version":1}' };
  const rows = Array.from({ length: 50 }, (_, ordinal) => {
    const id = `message-${ordinal}`;
    const parts = ordinal === 1 ? [{ type: "text", text: { secret: "private transcript text" } }] : [{ type: "text", text: id }];
    return { ordinal, id, payload: JSON.stringify({ id, role: "assistant", parts }) };
  });
  await database.save(scope, session, rows);

  const recent = await store.page(session.id);
  expect(recent.start).toBe(2);
  expect(recent.before).toBe(2);
  expect(recent.messages.map(({ id }) => id)).toEqual(rows.slice(2).map(({ id }) => id));
  await expect(store.page(session.id, recent.before)).rejects.toThrow(/^Stored transcript page at message 0 is malformed\.$/);
  expect((await database.messages(scope, session.id, recent.before)).rows).toEqual(rows.slice(0, 2).reverse());
});

test("stored transcript pages preserve custom parts, tool payloads, and provider metadata", async () => {
  const scope = guardedScope();
  const database = SessionStore.inMemory();
  const store = sessionStore(scope, database);
  const session = { id: "custom", workspace: "/work", updated: 1, payload: '{"version":1}' };
  const message = {
    id: "reply", role: "assistant",
    metadata: { providerMetadata: { codex: { threadId: "thread", future: { trace: ["kept"] } }, another: { trace: ["kept"] } } },
    parts: [
      { type: "data-future", data: { opaque: ["kept"] }, providerExtension: "kept" },
      { type: "tool-provider_tool", toolCallId: "call", state: "output-available", input: { arg: null }, output: { arbitrary: true } },
    ],
  };
  await database.save(scope, session, [{ ordinal: 0, id: message.id, payload: JSON.stringify(message) }]);
  expect(await store.page(session.id)).toMatchObject({ start: 0, messages: [message], before: undefined });
});

test("an unreadable page of session descriptors does not hide older sessions or change stored data", async () => {
  const scope = guardedScope();
  const database = SessionStore.inMemory();
  const store = sessionStore(scope, database);
  const workspace = "/work";
  const future = { id: "future", workspace, updated: 7, payload: '{"version":2}' };
  const reply = { id: "reply", ordinal: 0, payload: '{"id":"reply","role":"assistant","parts":[]}', usage: { harness: "future", totalTokens: 12 } };
  await database.save(scope, future, [reply]);
  // The payload byte budget splits these across pages before reaching the supported descriptor.
  const malformed = "{" + " ".repeat(220_000);
  for (let updated = 2; updated <= 6; updated++) {
    await database.save(scope, { id: `unreadable-${updated}`, workspace, updated, payload: malformed }, []);
  }
  await store.save({ id: "kept", workspace, updated: 1, agent: "codex", title: "Kept", permissionMode: "default",
    status: "ready", waiting: false, queue: [] }, undefined, undefined, undefined);

  expect((await database.list(scope)).hasMore).toBe(true);
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  await host.ready;
  expect(host.sessions().map(({ id }) => id)).toEqual(["kept"]);
  expect((await database.list(scope)).rows[0]).toMatchObject(future);
  expect((await database.messages(scope, future.id)).rows[0]?.payload).toBe(reply.payload);
  expect((await store.usage(future.id)).total.totalTokens).toBe(12);
});

test("session descriptors retain structured and scalar harness overrides", async () => {
  const scope = guardedScope();
  const store = sessionStore(scope, SessionStore.inMemory());
  const overrides = { enabled: true, depth: 2, profile: "brief", settings: { allowed: ["docs", null] }, formats: ["text", { image: true }] };
  await store.save({ id: "configured", workspace: "/work", updated: 1, agent: "codex", title: "Configured", permissionMode: "default",
    status: "ready", waiting: false, queue: [] }, undefined, overrides, undefined);
  expect((await store.list())[0]?.overrides).toEqual(overrides);
});

test("a new host restores workspace sessions and their transcript on demand", async () => {
  const scope = guardedScope();
  const database = SessionStore.inMemory();
  const store = sessionStore(scope, database);
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  const first = await host.createSession("/one");
  const second = await host.createSession("/two");
  try {
    await host.send(first, "/exit");
    await until(() => host.chat(first).messages.length === 2 && host.chat(first).status === "ready");
    const chosen = host.sessions().find(({ id }) => id === first)!;
    await host.selectModel(first, { agent: chosen.agent, model: "echo", confirmed: { agent: chosen.agent, model: chosen.model ?? null } });
    expect((await store.list()).find(({ info }) => info.id === first)?.resume?.harnessId).toBe("echo");

    const reopenedStore = sessionStore(scope, database);
    const read: string[] = [];
    const reopened = createHost(scope, "desk", echoHarnesses, undefined, {
      ...reopenedStore,
      page(id, before) {
        read.push(id);
        return reopenedStore.page(id, before);
      },
    });
    await reopened.ready;
    expect(reopened.sessions().map(({ workspace }) => workspace).sort()).toEqual(["/one", "/two"]);
    expect(read).toEqual([]);
    await reopened.resume(first);
    expect(read).toEqual([first]);
    expect(reopened.chat(first).messages).toEqual(host.chat(first).messages);
    expect(reopened.sessions().find(({ id }) => id === first)?.model).toBe("echo");

    const other = createHost("another", "another", echoHarnesses, undefined, sessionStore(guardedScope(), database));
    await other.ready;
    expect(other.sessions()).toEqual([]);
    await reopened.removeSession(first);
    expect((await reopenedStore.page(first)).messages).toEqual([]);
    expect((await reopenedStore.list()).map(({ info }) => info.id)).toEqual([second]);
  } finally {
    await store.remove(first);
    await store.remove(second);
  }
});

test("an interrupted session keeps the partial transcript and retires its approval", async () => {
  const scope = guardedScope();
  const store = sessionStore(scope, SessionStore.inMemory());
  const id = "interrupted";
  await store.save({ id, agent: "codex", workspace: "/work", updated: 1, title: "Interrupted", permissionMode: "default",
    status: "streaming", waiting: true, queue: [] }, undefined, undefined, undefined, [{
    id: "reply", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "example", toolCallId: "call", state: "approval-requested", input: {}, approval: { id: "ask" } }],
  }]);
  try {
    const host = createHost(scope, "desk", echoHarnesses, undefined, store);
    const { messages, stream, error } = await host.resume(id);
    expect(host.sessions()[0].waiting).toBe(false);
    expect(messages[0].parts[0]).toMatchObject({ state: "output-error" });
    expect(stream).toBeNull();
    expect(error).toBe("The host stopped while this turn was running.");
  } finally {
    await store.remove(id);
  }
});

test("the last view releases the transcript after a live turn finishes", async () => {
  const scope = guardedScope();
  const store = sessionStore(scope, SessionStore.inMemory());
  let reads = 0;
  const host = createHost(scope, "desk", echoHarnesses, undefined, {
    ...store,
    page(id, before) {
      reads++;
      return store.page(id, before);
    },
  }, undefined, { warm: 0 }); // No warm window: the release is what this checks.
  const session = await host.createSession("/work");
  const releaseOne = host.retainChat(session);
  const releaseTwo = host.retainChat(session);
  try {
    const chat = host.chat(session);
    await host.send(session, "stay alive");
    await until(() => !!host.sessions()[0]?.waiting);
    releaseOne();
    expect(host.chat(session)).toBe(chat);
    releaseTwo();
    expect(host.chat(session)).toBe(chat);
    await host.approve(session, "a", "allow");
    await until(() => chat.status === "ready");
    const resumed = await untilReopened(() => host.chat(session), chat);
    expect(resumed).not.toBe(chat);
    await until(() => resumed.messages.length === 2);
    expect(reads).toBe(1);
    expect((await store.usage(session)).total.totalTokens).toBe(12_400);
  } finally {
    releaseOne();
    releaseTwo();
    await host.removeSession(session);
  }
});

async function untilReopened<T>(read: () => T, previous: T) {
  let result = previous;
  await until(() => (result = read()) !== previous);
  return result;
}

test("a host that restarts finds the turn it stopped settled: its running command failed, its text no longer streaming", async () => {
  const scope = guardedScope();
  const store = sessionStore(scope, SessionStore.inMemory());
  const id = "left-running";
  // As the last checkpoint wrote it while a command ran: the app quit before the command, or the turn, finished.
  await store.save({ id, agent: "claude-code", workspace: "/work", updated: 1, title: "Run", permissionMode: "default", status: "streaming", waiting: false, queue: [] }, undefined, undefined, undefined, [
    { id: "u1", role: "user", parts: [{ type: "text", text: "run it" }] },
    { id: "a1", role: "assistant", parts: [
      { type: "reasoning", text: "Running", state: "streaming" },
      { type: "tool-bash", toolCallId: "t1", state: "input-available", input: { command: "sleep 60" } },
      { type: "text", text: "Wait", state: "streaming" },
    ] },
  ]);
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  const release = host.retainChat(id);
  try {
    await host.ready;
    const chat = host.chat(id);
    await until(() => chat.messages.length === 2);
    const parts = chat.messages[1]?.parts ?? [];
    expect(parts.map((part) => ("state" in part ? part.state : undefined))).toEqual(["done", "output-error", "done"]);
    expect(host.sessions().find((session) => session.id === id)?.status).toBe("error");
    // Its history, read again (a mirror's), says the same.
    const history = await host.history?.(id);
    expect(history?.messages[1]?.parts.map((part) => ("state" in part ? part.state : undefined))).toEqual(["done", "output-error", "done"]);
  } finally {
    release();
  }
});
