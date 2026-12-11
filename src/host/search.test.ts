// Transcript search and the store's session digest: the scan runs in `koi-store`, so these read what a host and a mirror
// answer, not how the words are found (the Rust tests cover that, and the 50 MB timing).
import { generateId } from "ai";
import { expect, test } from "nsh/test";
import { SessionStore } from "koi-store";
import { createHost } from ".";
import { connect, serve, type Admit } from "../sync";
import { loopback } from "../sync/loopback";
import { echoHarnesses, until } from "../sync/testing";
import { summaryLine, summaryOf } from "./sessions";
import { sessionStore } from "./session-store";
import type { AgentMessage } from "./messages";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);
const info = (id: string, updated: number) => ({ id, agent: "claude-code" as const, workspace: "/work", updated, title: `Session ${id}`, permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] });
const said = (id: string, role: "user" | "assistant", text: string): AgentMessage => ({ id, role, parts: [{ type: "text", text }] });

async function seeded() {
  const store = sessionStore(`search-${generateId()}`, SessionStore.inMemory());
  const { digest } = await store.save(info("older", 1), undefined, undefined, undefined, [said("o0", "user", "Fix the parser bug"), said("o1", "assistant", "The parser had an off by one error. ".repeat(10))]);
  await store.save(info("newer", 2), undefined, undefined, undefined, [said("n0", "user", "Run the parser tests"), said("n1", "assistant", "All of them pass.")]);
  return { store, digest };
}

test("a save answers the lines a list shows, and a host's sessions carry them from the store", async () => {
  const { store, digest } = await seeded();
  expect(digest).toMatchObject({ messages: 2, prompts: 1, lastPrompt: "Fix the parser bug", pending: 0, lastActivity: 1 });
  expect(digest.lastReply.length).toBeLessThanOrEqual(160);
  const host = createHost("desk", "desk", echoHarnesses, undefined, store);
  await host.ready;
  const older = host.sessions().find((session) => session.id === "older")!;
  expect(older.digest).toEqual(digest);
  // The wire carries them with the lines clipped.
  const line = summaryOf(older).digest!.lastReply;
  expect(line.length).toBeLessThanOrEqual(summaryLine);
  expect(line.endsWith("…")).toBe(true);
});

test("a host searches its transcripts, newest session first or best match first, a page at a time", async () => {
  const { store } = await seeded();
  const host = createHost("desk", "desk", echoHarnesses, undefined, store);
  await host.ready;
  const recent = await host.search!("PARSER", { limit: 2 });
  expect(recent.hits.map(({ session, ordinal, role, kind }) => [session, ordinal, role, kind])).toEqual([["newer", 0, "user", "text"], ["older", 1, "assistant", "text"]]);
  expect(recent.hits[0].snippet).toBe("Run the parser tests");
  expect(recent.hits[0].ranges).toEqual([{ start: 8, end: 14 }]);
  const rest = await host.search!("parser", { limit: 2, cursor: recent.next });
  expect(rest.hits.map(({ session, ordinal }) => [session, ordinal])).toEqual([["older", 0]]);
  expect(rest.next).toBeUndefined();
  const best = await host.search!("parser", { relevance: true, limit: 1 });
  expect(best.hits[0].role).toBe("user");
  expect((await host.search!("no such words")).hits).toEqual([]);
});

test("a mirror searches the host's transcripts through the wire", async () => {
  const { store } = await seeded();
  const host = createHost("desk", "desk", echoHarnesses, undefined, store);
  await host.ready;
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  await until(() => remote.search !== undefined);
  const page = await remote.search!("of them PASS");
  expect(page.hits.map(({ session, ordinal }) => [session, ordinal])).toEqual([["newer", 1]]);
  // The host without storage has nothing to search, and says so by not offering it.
  const bare = createHost("bare", "bare", echoHarnesses);
  const [left, right] = loopback();
  serve(bare, left, admit);
  const mirror = await connect(right, "424242");
  expect(mirror.search).toBeUndefined();
});
