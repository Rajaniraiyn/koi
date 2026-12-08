import { generateId } from "ai";
import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import { createHost } from ".";
import { deferred } from "../lib/deferred";
import { echoHarnesses, until } from "../sync/testing";
import { sessionStore } from "./session-store";
import { fakeSystem } from "./testing";

const setup = () => {
  const scope = `follow-up-test-${generateId()}`;
  return { scope, database: SessionStore.inMemory(), system: fakeSystem().system };
};

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return String(error);
  }
  return "";
}

test("a cold host restores ordered queue summaries, reads only the selected attachments and commits a claim before launch", async () => {
  const { scope, database, system } = setup();
  const store = sessionStore(scope, database);
  const original = createHost(scope, "Desk", echoHarnesses, system, store);
  const id = await original.createSession("/work");
  await original.send(id, "hold this turn");
  await until(() => original.sessions()[0].waiting);
  await original.queue(id, "with attachment", [{ name: "notes.txt", mediaType: "text/plain", data: "aGk=" }]);
  await original.queue(id, "later");
  await original.stop(id);
  await until(() => original.sessions()[0].status === "ready");
  // A second controller over the same database simulates reopening after this one has stopped.
  const loading: string[] = [];
  const blocked = deferred<void>();
  const entered = deferred<void>();
  const reopened = createHost(scope, "Desk", echoHarnesses, system, {
    ...store,
    queue: {
      ...store.queue,
      files(session, prompt) {
        loading.push(prompt);
        return store.queue.files(session, prompt);
      },
      async claim(...args) {
        entered.resolve();
        await blocked.promise;
        await store.queue.claim(...args);
      },
    },
  });
  await reopened.ready;
  const rows = () => reopened.sessions()[0].queue;
  const attached = rows()[0].id;
  const later = rows()[1].id;
  expect(rows().map(({ text, images }) => [text, images])).toEqual([["with attachment", 1], ["later", 0]]);
  await reopened.moveQueued(id, later, 0);
  await reopened.editQueued(id, attached, "edited attachment");
  await reopened.queue(id, "keep held after restart");
  expect(loading).toEqual([]);
  expect(rows().map(({ text }) => text)).toEqual(["later", "edited attachment", "keep held after restart"]);
  expect(reopened.sessions()[0].waiting).toBe(false);

  const sending = reopened.unqueue(id, attached, true);
  await entered.promise;
  try {
    expect(loading).toEqual([attached]);
    expect((await store.queue.list()).get(id)?.some((row) => row.id === attached)).toBe(true);
    expect((await store.page(id)).messages.some((message) => message.id === attached)).toBe(false);
    expect(reopened.sessions()[0].waiting).toBe(false);
  } finally {
    blocked.resolve();
  }
  await sending;
  await until(() => reopened.sessions()[0].waiting);
  expect((await store.queue.list()).get(id)?.map(({ id }) => id)).not.toContain(attached);
  const sent = (await store.page(id)).messages.find((message) => message.id === attached);
  expect(sent?.parts).toContainEqual({ type: "file", mediaType: "text/plain", url: "data:text/plain;base64,aGk=", filename: "notes.txt" });
  await reopened.stop(id);
  await reopened.removeSession(id);
});

test("send now holds a queued steer until the harness acknowledges it", async () => {
  const { scope, database, system } = setup();
  const store = sessionStore(scope, database);
  const host = createHost(scope, "Desk", echoHarnesses, system, store);
  const id = await host.createSession("/work");
  await host.send(id, "await approval");
  await until(() => host.sessions()[0].waiting);
  await host.queue(id, "send this now");
  const prompt = host.sessions()[0].queue[0].id;
  await host.unqueue(id, prompt, true);
  expect((await store.queue.list()).get(id)?.[0].note).toContain("Delivery unconfirmed");
  expect(await failure(() => host.unqueue(id, prompt, true))).toContain("has not confirmed");
  await host.approve(id, "a", "allow");
  await until(() => host.sessions()[0].queue.length === 0);
  expect((await store.queue.list()).get(id)).toBeUndefined();
  await host.removeSession(id);
});
