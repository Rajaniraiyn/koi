// Measures the path from a session switch to its first transcript: the store's tail page, the parse, the SDK's validation,
// the host's chat load, and the same through a mirror (the phone's path). Prints timings; asserts only generous bounds.
import { generateId, safeValidateUIMessages } from "ai";
import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import { connect } from "../sync/connect";
import { loopback } from "../sync/loopback";
import { serve } from "../sync/serve";
import { echoHarnesses, until } from "../sync/testing";
import { createHost } from ".";
import { type AgentMessage, metadataSchema } from "./messages";
import { heavyTranscript } from "./long-sessions";
import { sessionStore } from "./session-store";

const now = () => (globalThis.performance ?? Date).now();
const timed = async <T>(run: () => Promise<T> | T) => {
  const at = now();
  const value = await run();
  return { value, ms: Math.round((now() - at) * 10) / 10 };
};

const turns = 2000;

test("measure: switching to a large session, local and mirrored", async () => {
  const scope = `perf-${generateId()}`;
  const database = SessionStore.inMemory();
  const store = sessionStore(scope, database);
  const info = { id: "big", agent: "claude-code" as const, workspace: "/work", updated: 1, title: "Big", permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] };
  const all = heavyTranscript(turns, 20_000);
  await store.save(info, undefined, undefined, undefined, []);
  for (let start = 0; start < all.length; start += 100) await store.save(info, undefined, undefined, undefined, all.slice(start, start + 100), start);

  const report: Record<string, number> = {};
  const native = await timed(() => database.messages(scope, "big", undefined, 48));
  report.nativeQuery = native.ms;
  report.pageBytes = native.value.rows.reduce((sum, row) => sum + row.payload.length, 0);
  report.pageRows = native.value.rows.length;
  const parsed = await timed(() => native.value.rows.map((row) => JSON.parse(row.payload)));
  report.parse = parsed.ms;
  report.validate = (await timed(() => safeValidateUIMessages<AgentMessage>({ messages: parsed.value.reverse(), metadataSchema: metadataSchema.optional() }))).ms;
  report.storePage = (await timed(() => store.page("big"))).ms;

  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  await host.ready;
  const local = await timed(async () => {
    const release = host.retainChat("big");
    const chat = host.chat("big");
    await until(() => chat.messages.length > 0);
    return release;
  });
  report.localSwitch = local.ms;
  local.value();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const again = await timed(async () => {
    const release = host.retainChat("big");
    const chat = host.chat("big");
    await until(() => chat.messages.length > 0);
    release();
  });
  report.localSwitchAgain = again.ms;

  const resumed = await timed(async () => JSON.stringify((await host.resume("big")).messages).length);
  report.resumeBytes = resumed.value;
  report.resumeMs = resumed.ms;
  const [here, there] = loopback();
  serve(host, here, () => "token");
  const remote = await connect(there, "token");
  try {
    const mirrored = await timed(async () => {
      const chat = remote.chat("big");
      await until(() => chat.messages.length > 0);
    });
    report.mirroredSwitch = mirrored.ms;
  } finally {
    remote.close?.();
  }
  console.log(`switch-perf ${JSON.stringify(report)}`);
  expect(report.storePage).toBeLessThan(5000);
}, 300_000);
