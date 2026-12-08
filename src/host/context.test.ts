import type { HarnessV1StartOptions } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { createHost } from ".";
import { echo, echoHarnesses } from "../harness/echo";
import type { HarnessContext } from "../harness/define";
import { until } from "../sync/testing";
import { cacheOf, isStale } from "./context";
import type { AgentMessage } from "./messages";

const reply = (completedAt?: number, providerMetadata?: Record<string, Record<string, never>>): AgentMessage =>
  ({ id: "r", role: "assistant", parts: [], metadata: { completedAt, providerMetadata } });
const readsCache: HarnessContext = { promptCache: () => ({ ttlMs: 1_000, tokens: 250_000 }) };

test("a finished reply leaves a cache only where its harness declares one and the reply says", () => {
  expect(cacheOf({ harnessId: "h", context: readsCache }, reply(10_000, { h: {} }))).toEqual({ expiresAt: 11_000, tokens: 250_000 });
  // No `promptCache` (Codex): no cache, so nothing ever goes stale.
  expect(cacheOf({ harnessId: "h", context: { compact: true } }, reply(10_000, { h: {} }))).toBeUndefined();
  expect(cacheOf({ harnessId: "h" }, reply(10_000, { h: {} }))).toBeUndefined();
  // The harness cannot tell for this reply, or it never finished.
  expect(cacheOf({ harnessId: "h", context: { promptCache: () => undefined } }, reply(10_000, { h: {} }))).toBeUndefined();
  expect(cacheOf({ harnessId: "h", context: readsCache }, reply(undefined, { h: {} }))).toBeUndefined();
  expect(cacheOf({ harnessId: "h", context: readsCache }, reply(10_000))).toBeUndefined();
  expect(cacheOf({ harnessId: "h", context: readsCache }, undefined)).toBeUndefined();
});

test("a conversation is stale once its cache expired and it holds enough tokens, never while a turn runs", () => {
  const cache = { expiresAt: 1_000, tokens: 250_000 };
  expect(isStale(cache, 1_001, 200_000, false)).toBe(true);
  expect(isStale(cache, 1_000, 200_000, false)).toBe(false);
  expect(isStale(cache, 900, 200_000, false)).toBe(false);
  expect(isStale(cache, 1_001, 250_001, false)).toBe(false);
  expect(isStale(cache, 1_001, 250_000, false)).toBe(true);
  expect(isStale(cache, 1_001, 200_000, true)).toBe(false);
  expect(isStale(undefined, 1_001, 200_000, false)).toBe(false);
});

/** Echo as a harness with the given context, whose finish metadata sits under its own id, recording each compaction. */
function withContext(harnessId: string, context: HarnessContext, compacted: { instructions?: string; model?: string }[]) {
  return {
    ...echo,
    harnessId,
    context,
    async doStart(options: HarnessV1StartOptions) {
      const session = await echo.doStart(options);
      return { ...session, doCompact: async (instructions?: string, settings?: { model?: string }) => void compacted.push({ instructions, model: settings?.model }) };
    },
  };
}

test("a session keeps the cache its last turn left, and loses it with the model", async () => {
  const compacted: { instructions?: string }[] = [];
  const harness = withContext("claude-code", readsCache, compacted);
  // The echo's finish metadata is keyed "claude-code", the id this harness stands in for.
  const host = createHost("context-test", "desk", { ...echoHarnesses, "claude-code": { harness } });
  const id = await host.createSession("/work");
  try {
    const session = () => host.sessions().find((each) => each.id === id);
    await host.send(id, "/exit");
    await until(() => session()?.status === "ready" && session()?.cache !== undefined);
    const cache = session()?.cache;
    expect(cache?.tokens).toBe(250_000);
    expect(cache && cache.expiresAt > Date.now() - 5_000).toBe(true);
    await host.selectModel(id, { agent: "claude-code", model: "sonnet", confirmed: { agent: "claude-code", model: null } });
    expect(session()?.cache).toBeUndefined();
  } finally {
    await host.removeSession(id);
  }
});

test("a harness with no cache life leaves none, and compaction is offered only to one that declares it", async () => {
  const compacted: { instructions?: string; model?: string }[] = [];
  const quiet = withContext("codex", { compact: true }, compacted);
  const refusing = { ...echo, harnessId: "opencode" };
  const host = createHost("context-quiet", "desk", { ...echoHarnesses, codex: { harness: quiet }, opencode: { harness: refusing } });
  const id = await host.createSession("/work");
  const other = await host.createSession("/work");
  try {
    await host.setAgent(id, "codex");
    await host.setAgent(other, "opencode");
    await host.send(id, "/exit");
    await until(() => host.sessions().find((each) => each.id === id)?.status === "ready");
    expect(host.sessions().find((each) => each.id === id)?.cache).toBeUndefined();
    // Idle, and the harness declares `compact`: the runtime's own compaction runs once, with the session's model.
    await host.compact(id);
    expect(compacted).toEqual([{ instructions: undefined, model: undefined }]);
    // Declared nothing: refused, nothing run.
    await host.send(other, "/exit");
    await until(() => host.sessions().find((each) => each.id === other)?.status === "ready");
    await expect(host.compact(other)).rejects.toThrow("cannot compact");
    expect(compacted.length).toBe(1);
  } finally {
    await host.removeSession(id);
    await host.removeSession(other);
  }
});

test("a running turn is not compacted", async () => {
  const compacted: { instructions?: string }[] = [];
  const host = createHost("context-busy", "desk", { ...echoHarnesses, codex: { harness: withContext("codex", { compact: true }, compacted) } });
  const id = await host.createSession("/work");
  try {
    await host.setAgent(id, "codex");
    await host.send(id, "hello");
    await until(() => host.sessions().find((each) => each.id === id)?.status === "streaming");
    await expect(host.compact(id)).rejects.toThrow("Wait for the agent");
    expect(compacted).toEqual([]);
  } finally {
    await host.stop(id);
    await host.removeSession(id);
  }
});

test("a compaction the runtime makes is a turn the chat follows, marked as a compaction, and its end leaves the session idle", async () => {
  let watcher: Parameters<NonNullable<Awaited<ReturnType<typeof echo.doStart>>["observeUnprompted"]>>[0] | undefined;
  const harness = {
    ...echo,
    context: { compact: true } as const,
    async doStart(options: HarnessV1StartOptions) {
      const session = await echo.doStart(options);
      return {
        ...session,
        observeUnprompted(observer: NonNullable<typeof watcher>) {
          watcher = observer;
          return session.observeUnprompted(observer);
        },
        async doCompact() {
          const sink = watcher?.turn("compaction");
          if (!sink) throw new Error("the host took no turn");
          sink.drive({ done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: async () => { throw new Error("no host tools"); } });
          sink.emit({ type: "stream-start", warnings: [] });
          sink.emit({ type: "compaction", trigger: "manual", summary: "", tokensBefore: 280_000, tokensAfter: 9_000 });
          sink.emit({ type: "finish-step", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } });
          sink.emit({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, totalUsage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } });
        },
      };
    },
  };
  const host = createHost("context-turn", "desk", { ...echoHarnesses, codex: { harness } });
  const id = await host.createSession("/work");
  try {
    await host.setAgent(id, "codex");
    await host.send(id, "/exit");
    await until(() => host.sessions().find((each) => each.id === id)?.status === "ready" && host.chat(id).messages.length === 2);
    await host.compact(id);
    await until(() => host.chat(id).messages.length === 3 && host.sessions().find((each) => each.id === id)?.status === "ready");
    const compaction = host.chat(id).messages[2];
    expect(compaction.role).toBe("assistant");
    // Marked as the compaction it is, not as the agent continuing on its own or woken by a run.
    expect(compaction.parts[0]).toMatchObject({ type: "data-wake", data: { cause: "compaction", runs: [] } });
  } finally {
    await host.removeSession(id);
  }
});
