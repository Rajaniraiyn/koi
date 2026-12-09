import { generateId } from "ai";
import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { createHost } from ".";
import { echoHarnesses, until } from "../sync/testing";
import { keptRecords, sessionStore } from "./session-store";
import { z } from "zod";
import { sleep } from "../lib/sleep";

test("an archived session leaves the list, keeps its transcript compressed, and comes back exactly", async () => {
  const scope = `archive-test-${generateId()}`;
  const database = SessionStore.inMemory();
  const store = sessionStore(scope, database);
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  const id = await host.createSession("/work");
  await host.send(id, "/exit");
  await until(() => host.chat(id).status === "ready" && host.chat(id).messages.length === 2);
  await until(() => !!host.sessions().find((session) => session.id === id)?.hasMessages);
  const before = (await database.messages(scope, id)).rows;

  await host.archiveSession(id);
  expect(host.sessions().some((session) => session.id === id)).toBe(false);
  expect(host.archived().map((session) => session.id)).toEqual([id]);
  expect((await database.messages(scope, id)).rows).toEqual([]);
  // Its prompts still count.
  expect((await store.prompts(id)).rows.length).toBe(1);

  // A relaunch lists it as archived.
  const reopened = createHost(scope, "desk", echoHarnesses, undefined, sessionStore(scope, database));
  await reopened.ready;
  expect(reopened.archived().map((session) => session.id)).toEqual([id]);

  await reopened.unarchiveSession(id);
  expect(reopened.sessions().some((session) => session.id === id)).toBe(true);
  expect((await database.messages(scope, id)).rows).toEqual(before);
  const chat = reopened.chat(id);
  await until(() => chat.messages.length === 2);
});

test("kept records read back in order, and a write before they load wins", async () => {
  const scope = `records-test-${generateId()}`;
  const database = SessionStore.inMemory();
  const schema = z.object({ n: z.number() });
  const first = keptRecords(sessionStore(scope, database), "thing", schema);
  first.set("b", { n: 1 });
  first.set("a", { n: 2 });
  first.remove("b");
  first.set("c", { n: 3 });
  await first.loaded;
  // Writes land in the background, in the order made; a fresh reader sees them once they have.
  const read = async () => {
    const again = keptRecords(sessionStore(scope, database), "thing", schema);
    await again.loaded;
    return again.all();
  };
  for (let i = 0; i < 100 && (await read()).length !== 2; i++) await sleep(10);
  expect(await read()).toEqual([{ n: 2 }, { n: 3 }]);
  const racing = keptRecords(sessionStore(scope, database), "thing", schema);
  racing.set("a", { n: 9 });
  await racing.loaded;
  expect(racing.get("a")).toEqual({ n: 9 });
  expect(racing.get("c")).toEqual({ n: 3 });
});
