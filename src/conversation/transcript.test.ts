import { expect, test } from "nsh/test";
import { signal } from "nsh";
import type { AgentMessage } from "../host/messages";
import { syntheticSession } from "./synthetic";
import { pageSize, type Source, transcript } from "./transcript";

const store = syntheticSession(1200);
const total = store.length;

/** A session whose last `live` messages are the chat's and whose older ones come by pages, counting what it reads. */
function fixture(options: { live?: number; fail?: () => boolean; online?: () => boolean } = {}) {
  const first = Math.max(0, total - (options.live ?? pageSize));
  const live = signal<readonly AgentMessage[]>(store.slice(first));
  const base = signal<number | undefined>(first > 0 ? first : undefined);
  const key = signal("a");
  const fetched: number[] = [];
  const held = new Set<AgentMessage>();
  const waiting: (() => void)[] = [];
  let hold = false;
  const source: Source = {
    live,
    base,
    key,
    online: options.online,
    history: () => async (before) => {
      fetched.push(before);
      if (hold) await new Promise<void>((resolve) => waiting.push(resolve));
      if (options.fail?.()) throw new Error("The host is offline");
      const start = Math.max(0, before - pageSize);
      // As a database does: new objects on each read.
      const messages = store.slice(start, before).map((message) => ({ ...message }));
      messages.forEach((message) => held.add(message));
      return { messages, before: start > 0 ? start : undefined };
    },
  };
  const window = transcript(source);
  return {
    window, live, base, key, fetched,
    hold: (on: boolean) => { hold = on; if (!on) waiting.splice(0).forEach((resolve) => resolve()); },
  };
}
const ids = (messages: readonly AgentMessage[]) => messages.map(({ id }) => id);

test("a chat opens on all its own messages, with the store's earlier ones still to read", () => {
  const { window, live } = fixture({ live: 400 });
  expect(window.messages()).toBe(live());
  expect(window.earlier()).toBe(true);
});

test("going up reads the store's page before what is held, and joins it on", async () => {
  const { window, fetched } = fixture({ live: 96 });
  expect(window.messages().length).toBe(96);
  await window.up();
  expect(fetched).toEqual([total - 96]);
  expect(window.messages().length).toBe(96 + pageSize);
  expect(ids(window.messages())).toEqual(ids(store.slice(total - 96 - pageSize)));
  await window.up();
  expect(fetched).toEqual([total - 96, total - 96 - pageSize]);
  expect(ids(window.messages())).toEqual(ids(store.slice(total - 96 - 2 * pageSize)));
});

test("a read that is already under way is not asked again", async () => {
  const { window, fetched, hold } = fixture();
  hold(true);
  const first = window.up();
  void window.up();
  expect(window.loading()).toBe(true);
  hold(false);
  await first;
  expect(fetched.length).toBe(1);
  expect(window.loading()).toBe(false);
});

test("reading up to the store's start holds every page, with no gap or repeat, and the stream is still drawn", async () => {
  const { window, live, fetched } = fixture();
  for (let page = 0; window.earlier() && page < 100; page++) await window.up();
  expect(window.earlier()).toBe(false);
  expect(fetched.length).toBe(Math.ceil((total - pageSize) / pageSize));
  expect(ids(window.messages())).toEqual(ids(store));
  live.set([...live(), { id: "later", role: "assistant", parts: [{ type: "text", text: "Streaming" }] }]);
  expect(window.messages().at(-1)?.id).toBe("later");
  // Nothing is left to read.
  await window.up();
  expect(fetched.length).toBe(Math.ceil((total - pageSize) / pageSize));
});

test("a read that returns after the session changed is dropped", async () => {
  const { window, key, hold } = fixture();
  hold(true);
  const read = window.up();
  key.set("b");
  hold(false);
  await read;
  expect(window.held().length).toBe(0);
  expect(window.loading()).toBe(false);
});

test("a failed read says why, keeps the window, and a retry reads it again", async () => {
  let failing = true;
  const { window, fetched } = fixture({ fail: () => failing });
  await window.up();
  expect(window.error()?.message).toBe("The host is offline");
  expect(window.held().length).toBe(0);
  failing = false;
  await window.retry();
  expect(window.error()).toBe(undefined);
  expect(fetched.length).toBe(2);
  expect(window.held().length).toBe(pageSize);
});

test("offline, a read is not made; it is made once the machine is back", async () => {
  const online = signal(false);
  const { window, fetched } = fixture({ online });
  await window.up();
  expect(fetched.length).toBe(0);
  expect(window.error()?.offline).toBe(true);
  online.set(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(fetched.length).toBe(1);
  expect(window.error()).toBe(undefined);
});

test("a chat that slides forward keeps the messages that slid out, and a read under way still joins on", async () => {
  const { window, live, base, hold, fetched } = fixture({ live: 96 });
  hold(true);
  const read = window.up();
  const slid = live().slice(0, 10);
  live.set(live().slice(10));
  base.set(total - 96 + 10);
  const shown = window.messages();
  expect(shown.slice(0, 10)).toEqual(slid);
  expect(shown.length).toBe(96);
  hold(false);
  await read;
  expect(fetched).toEqual([total - 96]);
  expect(ids(window.messages())).toEqual(ids(store.slice(total - 96 - pageSize)));
  expect(window.loading()).toBe(false);
});

test("another chat starts over", async () => {
  const { window, live, key } = fixture({ live: 96 });
  await window.up();
  expect(window.held().length).toBe(pageSize);
  live.set(store.slice(0, 20));
  key.set("b");
  expect(window.held().length).toBe(0);
  expect(window.messages().length).toBe(20);
});
