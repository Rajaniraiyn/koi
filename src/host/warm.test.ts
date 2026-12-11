import { generateId } from "ai";
import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import { slowHarnesses } from "../harness/echo";
import { until } from "../sync/testing";
import { echoHarnesses } from "../harness/echo";
import { createHost, type Harnesses } from ".";
import { seedHeavy } from "./long-sessions";
import { sessionStore } from "./session-store";

/** A host over a store seeded with `ids`; `pages` lists the reads of the newest page by session. */
async function fixture(ids: string[], warm: number, harnesses: Harnesses = echoHarnesses) {
  const scope = `warm-${generateId()}`;
  const store = sessionStore(scope, SessionStore.inMemory());
  await seedHeavy(store, ids, 10, 500);
  const pages: string[] = [];
  const counted = { ...store, page: (id: string, before?: number) => (pages.push(`${id}:${before ?? "tail"}`), store.page(id, before)) };
  const host = createHost(scope, "warm", harnesses, undefined, counted, undefined, { warm });
  await host.ready;
  return { host, pages };
}

/** Opens `id` as a view does and lets it go. */
async function visit(host: Awaited<ReturnType<typeof fixture>>["host"], id: string) {
  const release = host.retainChat(id);
  const chat = host.chat(id);
  await until(() => chat.messages.length > 0);
  release();
  return chat;
}

test("switching back to a recently seen session does not read the store again", async () => {
  const { host, pages } = await fixture(["a", "b", "c"], 2);
  const first = await visit(host, "a");
  await visit(host, "b");
  expect(pages).toEqual(["a:tail", "b:tail"]);
  expect(host.chat("a")).toBe(first);
  const release = host.retainChat("a");
  expect(host.chat("a").messages.length).toBe(20);
  release();
  expect(pages).toEqual(["a:tail", "b:tail"]);
});

test("the warm chats are bounded: the least recently left is unloaded first", async () => {
  const { host, pages } = await fixture(["a", "b", "c", "d"], 2);
  const chats = new Map<string, unknown>();
  for (const id of ["a", "b", "c", "d"]) chats.set(id, await visit(host, id));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(host.warmChats()).toEqual(["c", "d"]);
  expect(host.chat("d")).toBe(chats.get("d"));
  expect(host.chat("c")).toBe(chats.get("c"));
  // `a` was unloaded: opening it makes a new chat and reads the store again.
  const again = host.retainChat("a");
  expect(host.chat("a")).not.toBe(chats.get("a"));
  await until(() => host.chat("a").messages.length > 0);
  expect(pages.filter((read) => read === "a:tail").length).toBe(2);
  again();
});

test("a retained chat is never unloaded, however many others come and go", async () => {
  const { host } = await fixture(["a", "b", "c", "d"], 1);
  const keep = host.retainChat("a");
  const chat = host.chat("a");
  await until(() => chat.messages.length > 0);
  for (const id of ["b", "c", "d"]) await visit(host, id);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(host.chat("a")).toBe(chat);
  expect(host.warmChats()).toEqual(["d"]);
  keep();
});

test("a running chat is never unloaded while it runs, and is once it has ended", async () => {
  const { host } = await fixture(["a"], 0, slowHarnesses(40, 25));
  const release = host.retainChat("a");
  const chat = host.chat("a");
  await until(() => chat.messages.length > 0);
  void host.send("a", "hello");
  await until(() => chat.status !== "ready");
  release();
  // Let go while its turn runs: it stays.
  expect(chat.status).not.toBe("ready");
  expect(host.chat("a")).toBe(chat);
  await until(() => chat.status === "ready");
  await new Promise((resolve) => setTimeout(resolve, 900));
  // Ended, saved and unviewed with no warm room: unloaded, so the next read is a chat of its own.
  expect(host.chat("a")).not.toBe(chat);
});

test("prefetching reads the newest page once and the view then finds it warm", async () => {
  const { host, pages } = await fixture(["a", "b"], 2);
  host.prefetchChat?.("b");
  host.prefetchChat?.("b");
  await until(() => pages.length > 0);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(pages).toEqual(["b:tail"]);
  expect(host.warmChats()).toEqual(["b"]);
  const release = host.retainChat("b");
  expect(host.chat("b").messages.length).toBe(20);
  expect(pages).toEqual(["b:tail"]);
  release();
});

test("prefetching a session with no messages reads nothing", async () => {
  const { host, pages } = await fixture(["a"], 2);
  const id = await host.createSession("/work");
  host.prefetchChat?.(id);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(pages).toEqual([]);
});

test("out of sight the warm chats are cut to the away budget, the read ones stay, and shown again they come back from the store", async () => {
  const ids = ["a", "b", "c", "d", "e"];
  const { host, pages } = await fixture(ids, 4);
  const shown = host.retainChat("e");
  const shownChat = host.chat("e");
  await until(() => shownChat.messages.length > 0);
  for (const id of ["a", "b", "c", "d"]) await visit(host, id);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(host.warmChats()).toEqual(["a", "b", "c", "d"]);
  const before = host.warmBytes();
  const chats = ids.length;

  host.rest(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  // The chat last left stays; the one a view holds is not a warm chat and is untouched.
  expect(host.warmChats()).toEqual(["d"]);
  const after = host.warmBytes();
  console.log(`AWAY host held: ${chats - 1} warm chats, ${before} B -> ${host.warmChats().length}, ${after} B`);
  expect(after).toBeLessThan(before / 3);
  expect(host.chat("e")).toBe(shownChat);
  expect(shownChat.messages.length).toBe(20);

  // Shown again: the budget is the usual one, and a chat that went is read from the store when it is opened.
  host.rest(false);
  const reads = pages.length;
  const back = host.retainChat("a");
  await until(() => host.chat("a").messages.length === 20);
  expect(pages.length).toBe(reads + 1);
  back();
  shown();
  expect(host.warmChats().length).toBeLessThanOrEqual(4);
});
