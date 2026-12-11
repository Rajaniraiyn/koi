// Memory of long sessions, measured as the runner's anonymous resident memory (`RssAnon` in /proc/self/status): the
// JS heap and every native allocation behind it, since nsh offers no heap statistics to a script. A session is
// opened, read, and let go many times; what it holds must go with it, so the process does not grow cycle after cycle.
import { readFile } from "fs/promises";
import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { echoHarnesses } from "../harness/echo";
import { until } from "../sync/testing";
import { createHost } from ".";
import { seedSessions } from "./long-sessions";
import { sessionStore } from "./session-store";

const mb = (kilobytes: number) => Math.round(kilobytes / 102.4) / 10;
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The anonymous resident memory in KiB, after the event loop has settled. */
async function anon() {
  await settle(60);
  return Number(/RssAnon:\s+(\d+)/.exec(await readFile("/proc/self/status", "utf8"))?.[1]);
}

test("opening, reading and leaving long sessions again and again does not grow the process", async () => {
  const store = sessionStore("memory", SessionStore.inMemory());
  const sessions = ["a", "b", "c", "d", "e", "f"];
  await seedSessions(store, sessions, 500);
  const host = createHost("memory", "memory", echoHarnesses, undefined, store, undefined, { warm: 0 });
  await host.ready;
  const stored = await anon();

  /** Opens `id` as a view does, reads every part it holds, scrolls to the top of its stored history page by page, lets go. */
  async function visit(id: string) {
    const release = host.retainChat(id);
    try {
      const chat = host.chat(id);
      await until(() => chat.messages.length > 0);
      let seen = 0;
      for (const message of chat.messages) for (const part of message.parts) seen += part.type.length;
      let before: number | undefined;
      do {
        const page = (await host.history?.(id, before)) ?? { messages: [] };
        for (const message of page.messages) for (const part of message.parts) seen += part.type.length;
        before = page.before;
      } while (before !== undefined);
      return seen;
    } finally {
      release();
    }
  }
  const cycle = async () => { for (const id of sessions) await visit(id); };

  // Held at once, every session's recent page is in memory; let go, they are not.
  const releases = sessions.map((id) => host.retainChat(id));
  for (const id of sessions) await until(() => host.chat(id).messages.length > 0);
  const open = await anon();
  const chats = sessions.map((id) => host.chat(id));
  releases.forEach((release) => release());
  await settle(1000);
  const reopened = sessions.map((id) => host.retainChat(id));
  // A session nobody reads is unloaded: opening it again makes a new chat, and the old one is garbage.
  expect(sessions.map((id, at) => host.chat(id) === chats[at])).toEqual(sessions.map(() => false));
  reopened.forEach((release) => release());
  await settle(1000);

  // The allocator and the collector grow in steps while the sessions load for the first time: measure from there on.
  for (let n = 0; n < 6; n++) await cycle();
  const warm = await anon();
  for (let n = 0; n < 12; n++) await cycle();
  const after = await anon();
  console.log(`memory: 3000 messages stored ${mb(stored)} MB, six sessions open ${mb(open)}, warm ${mb(warm)}, after 12 more cycles ${mb(after)} (${mb(after - warm)} MB growth)`);
  expect(after - warm).toBeLessThan(Math.max(5 * 1024, warm * 0.05));
}, 300_000);
