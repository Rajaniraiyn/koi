import { generateId } from "ai";
import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { createHost } from ".";
import { echoHarnesses, until } from "../sync/testing";
import { sessionStore } from "./session-store";

const guardedScope = () => `persistence-test-${generateId()}`;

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
  });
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
