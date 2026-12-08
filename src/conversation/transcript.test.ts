import { expect, test } from "nsh/test";
import { signal } from "nsh";
import type { AgentMessage } from "../host/messages";
import { syntheticSession } from "./synthetic";
import { pageSize, type Source, transcript } from "./transcript";

const store = syntheticSession(1200);
const total = store.length;

/** A session whose last `live` messages are the chat's and whose older ones come by pages, counting what it reads. */
function fixture(options: { live?: number; keep?: number; fail?: () => boolean; online?: () => boolean } = {}) {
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
  const window = transcript(source, { keep: options.keep });
  return {
    window, live, base, key, fetched,
    hold: (on: boolean) => { hold = on; if (!on) waiting.splice(0).forEach((resolve) => resolve()); },
  };
}
const ids = (messages: readonly AgentMessage[]) => messages.map(({ id }) => id);

test("a chat longer than the window opens on its last turns only", () => {
  const { window } = fixture({ live: total, keep: 288 });
  expect(window.messages().length).toBeLessThanOrEqual(288 + 2);
  expect(window.messages().at(-1)).toBe(store.at(-1));
  expect(window.earlier()).toBe(true);
  expect(window.newer()).toBe(false);
  // It begins where a turn does.
  expect(window.messages()[0].role === "user" || window.messages()[0].parts[0].type === "data-wake").toBe(true);
});

test("going up inside the chat takes a page at once; before it, reads the store's page before the window", async () => {
  const { window, fetched } = fixture({ live: 96, keep: 288 });
  expect(window.messages().length).toBe(96);
  await window.up();
  expect(fetched).toEqual([total - 96]);
  expect(window.messages().length).toBe(96 + pageSize);
  expect(ids(window.messages())).toEqual(ids(store.slice(total - 96 - pageSize)));
  await window.up();
  expect(fetched).toEqual([total - 96, total - 96 - pageSize]);
  expect(window.start()).toBe(total - 96 - 2 * pageSize);
});

test("a read that is already under way is not asked again", async () => {
  const { window, fetched, hold } = fixture();
  hold(true);
  const first = window.up();
  void window.up();
  expect(window.loading()).toBe("older");
  hold(false);
  await first;
  expect(fetched.length).toBe(1);
  expect(window.loading()).toBe(undefined);
});

test("reading up through the store keeps the window within its bound: the end nearest the live chat is let go", async () => {
  const { window, live, fetched } = fixture({ keep: 192 });
  for (let page = 0; page < 12; page++) {
    await window.up();
    // The reader is at the top of what shows.
    window.settle(0);
  }
  expect(fetched.length).toBe(12);
  expect(window.messages().length).toBeLessThanOrEqual(192 + pageSize);
  // The window lost its end: the chat's end is elsewhere, and the stream is not drawn.
  expect(window.newer()).toBe(true);
  const before = window.messages();
  live.set([...live(), { id: "later", role: "assistant", parts: [{ type: "text", text: "Streaming" }] }]);
  expect(window.messages()).toBe(before);
});

test("going down re-reads what was let go, and reaches the chat's end again", async () => {
  const { window, live, fetched } = fixture({ keep: 192 });
  for (let page = 0; page < 12; page++) {
    await window.up();
    window.settle(0);
  }
  const reads = fetched.length;
  expect(window.newer()).toBe(true);
  for (let step = 0; step < 40 && window.newer(); step++) {
    await window.down();
    window.settle(window.messages().length - 1);
  }
  expect(window.newer()).toBe(false);
  expect(fetched.length).toBeGreaterThan(reads);
  expect(window.messages().at(-1)).toBe(live().at(-1));
  expect(window.messages().length).toBeLessThanOrEqual(192 + pageSize);
  // What it shows is the store's own messages, in order, with no gap or repeat.
  const shown = ids(window.messages());
  expect(shown).toEqual(ids(store.slice(total - shown.length)));
});

test("latest lets go of every page and puts the window back on the chat's end", async () => {
  const { window, live } = fixture({ keep: 192 });
  for (let page = 0; page < 12; page++) {
    await window.up();
    window.settle(0);
  }
  expect(window.held().length).toBeGreaterThan(0);
  window.latest();
  expect(window.held().length).toBe(0);
  expect(window.newer()).toBe(false);
  expect(window.messages()).toBe(live());
});

test("a read that returns after the session changed is dropped", async () => {
  const { window, key, hold } = fixture();
  hold(true);
  const read = window.up();
  key.set("b");
  hold(false);
  await read;
  expect(window.held().length).toBe(0);
  expect(window.loading()).toBe(undefined);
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

test("a message in a page that is not held is read into the window", async () => {
  const { window, fetched } = fixture({ keep: 192 });
  const target = 100;
  const found = await window.reveal(target);
  expect(found?.id).toBe(store[target].id);
  expect(fetched.length).toBe(1);
  expect(window.messages().length).toBeLessThanOrEqual(pageSize);
  expect(window.newer()).toBe(true);
  // A message in the window is found where it is.
  expect((await window.reveal(target))?.id).toBe(store[target].id);
  expect(fetched.length).toBe(1);
  // And the reader can go on down to the chat.
  for (let step = 0; step < 60 && window.newer(); step++) await window.down();
  expect(window.newer()).toBe(false);
});

test("a chat whose window slides forward keeps the messages that slid out", () => {
  const { window, live, base } = fixture({ live: 96, keep: 288 });
  const slid = live().slice(0, 10);
  live.set(live().slice(10));
  base.set(total - 96 + 10);
  const shown = window.messages();
  expect(shown.slice(0, 10)).toEqual(slid);
  expect(shown.length).toBe(96);
});

test("another chat starts the window over", async () => {
  const { window, live, key } = fixture({ live: 96 });
  await window.up();
  expect(window.held().length).toBe(pageSize);
  live.set(store.slice(0, 20));
  key.set("b");
  expect(window.held().length).toBe(0);
  expect(window.messages().length).toBe(20);
});
