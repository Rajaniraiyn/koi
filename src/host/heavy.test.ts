// The heaviest session (300 turns of 15 calls, big outputs, nested agents, pending asks: `seedBusy`) must open and scroll
// to its first turn in a script's heap with the held window capped at 64 MB, where holding every output whole ran the
// 256 MB heap out. The store keeps a call's output over 32 KiB beside its message, so a page holds a preview.
import { readFile } from "fs/promises";
import { generateId } from "ai";
import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { createHost } from ".";
import { echoHarnesses, until } from "../sync/testing";
import { seedBusy } from "./long-sessions";
import { sessionStore } from "./session-store";
import { isToolPart } from "./messages";

const mb = (bytes: number) => Math.round(bytes / 104_857.6) / 10;
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cap = 64 * 1024 * 1024;

/** The anonymous resident memory in bytes after the event loop has settled (the JS heap and every native allocation). */
async function anon() {
  await settle(60);
  return Number(/RssAnon:\s+(\d+)/.exec(await readFile("/proc/self/status", "utf8"))?.[1]) * 1024;
}

test("the heaviest session opens and scrolls to its first turn under a 64 MB cap", async () => {
  const store = sessionStore(`heavy-${generateId()}`, SessionStore.inMemory());
  const raw = await seedBusy(store, ["busy"], 300);
  const host = createHost("heavy", "heavy", echoHarnesses, undefined, store, undefined, { warm: 0, heldBytes: cap });
  await host.ready;
  const stored = await anon();

  const release = host.retainChat("busy");
  const chat = host.chat("busy");
  await until(() => chat.messages.length > 0);
  const opened = await anon();
  // Scroll: every older page, parsed and let go, as a view paging up reads them.
  let pages = 0;
  let walked = 0;
  let largest = 0;
  let parts = 0;
  let before = host.historyBefore?.("busy");
  const started = Date.now();
  while (before !== undefined) {
    const page = (await host.history?.("busy", before)) ?? { messages: [] };
    const bytes = JSON.stringify(page.messages).length;
    walked += bytes;
    largest = Math.max(largest, bytes);
    parts += page.messages.reduce((sum, message) => sum + message.parts.length, 0);
    pages++;
    before = page.before;
  }
  const walking = Date.now() - started;
  const scrolled = await anon();
  const held = chat.messages.reduce((sum, message) => sum + JSON.stringify(message).length, 0);
  console.log(
    `heavy: 300 turns, ${mb(raw)} MB as the script holds them; stored ${mb(stored)} MB resident, opened ${mb(opened)}, scrolled ${mb(scrolled)}; ` +
      `${pages} pages walked in ${walking} ms, ${mb(walked)} MB parsed in all (largest page ${mb(largest)} MB), ${parts} parts; held at open ${mb(held)} MB`,
  );
  expect(held).toBeLessThan(cap);
  expect(walked).toBeLessThan(cap);
  expect(largest).toBeLessThan(1024 * 1024 + 64 * 1024);
  expect(scrolled - opened).toBeLessThan(cap);

  // A call whose output the store kept apart draws a preview and reads the whole output when asked.
  const last = chat.messages.at(-1)!;
  const [index, call] = last.parts.flatMap((part, at) => (isToolPart(part) && part.body ? [[at, part] as const] : []))[0];
  expect(call.body).toMatchObject({ message: last.id, part: index });
  expect(call.body!.bytes).toBeGreaterThan(32 * 1024);
  const whole = await host.body?.("busy", last.id, index);
  expect(JSON.stringify(whole).length).toBe(call.body!.bytes);
  expect(JSON.stringify(call.state === "output-available" ? call.output : undefined).length).toBeLessThan(40 * 1024);

  // The transcript is searchable by what a preview left out.
  const found = await host.search?.("line 2400 of the output of call 295", { limit: 5 });
  expect(found?.hits.length).toBeGreaterThan(0);
  release();
}, 300_000);

test("warm chats are let go by bytes as well as by count", async () => {
  const store = sessionStore(`warm-${generateId()}`, SessionStore.inMemory());
  await seedBusy(store, ["a", "b", "c"], 40);
  const host = createHost("warm", "warm", echoHarnesses, undefined, store, undefined, { warm: 6, heldBytes: 1_500_000 });
  await host.ready;
  for (const id of ["a", "b", "c"]) {
    const release = host.retainChat(id);
    await until(() => host.chat(id).messages.length > 0);
    release();
    await settle(20);
  }
  await settle(200);
  // Each holds up to a page of previews (some 1 MB): three are past 1.5 MB, so the oldest left go.
  expect(host.warmChats().length).toBeLessThan(3);
  expect(host.warmChats().at(-1)).toBe("c");
});
