import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import type { AgentMessage } from "./messages";
import { sessionStore } from "./session-store";
import type { SessionInfo } from "./sessions";

const session: SessionInfo = {
  id: "thread", workspace: "/project", agent: "claude-code", permissionMode: "default", title: "Thread",
  status: "ready", waiting: false, updated: 1, queue: [],
};

test("stored prompt summaries page by position and recall only the selected prompt text", async () => {
  const database = SessionStore.inMemory();
  const store = sessionStore("owner", database);
  const text = "🙂".repeat(300);
  const messages: AgentMessage[] = Array.from({ length: 50 }, (_, index) => ({
    id: `prompt-${index}`, role: "user", parts: [{ type: "text", text: index === 49 ? text : `Prompt ${index}` }],
  }));
  messages.at(-1)!.parts.push({ type: "file", mediaType: "text/plain", url: "data:text/plain;base64,aGVsbG8=" });
  await store.save(session, undefined, undefined, undefined, messages);
  const latest = await store.prompts(session.id);
  expect(latest.rows).toHaveLength(48);
  expect(latest.rows[0]).toEqual({ id: "prompt-49", ordinal: 49, preview: "🙂".repeat(240) });
  expect(latest.before).toBe(2);
  const earlier = await store.prompts(session.id, latest.before);
  expect(earlier.rows.map(({ id }) => id)).toEqual(["prompt-1", "prompt-0"]);
  expect(earlier.before).toBeUndefined();
  expect(await store.prompt(session.id, "prompt-49")).toBe(text);
  expect(await sessionStore("other", database).prompt(session.id, "prompt-49")).toBeUndefined();
});

test("usage aggregates normalized assistant reports, surviving prompt rewrites without duplicating replaced usage", async () => {
  const store = sessionStore("owner", SessionStore.inMemory());
  const prompt: AgentMessage = { role: "user", id: "input", parts: [{ type: "text", text: "Ask" }] };
  const reply: AgentMessage = {
    role: "assistant", id: "reply", parts: [{ type: "text", text: "Answer" }],
    metadata: {
      model: "requested", reportedModel: "reported", harness: "claude-code", costUsd: 0.02,
      usage: { inputTokens: 32, outputTokens: 8, inputTokenDetails: { cacheReadTokens: 0 } },
      providerMetadata: { extra: { cumulativeTokens: 900 } },
    },
  };
  await store.save(session, undefined, undefined, undefined, [prompt, reply]);
  const usage = await store.usage(session.id);
  expect(usage.total.messages).toBe(1);
  expect(usage.total.totalTokens).toBe(40);
  expect(usage.total.cacheReadTokens).toBe(0);
  expect(usage.total.cacheWriteTokens).toBeUndefined();
  expect(usage.models.map(({ harness, model }) => [harness, model])).toEqual([["claude-code", "reported"]]);
  await store.save(session, undefined, undefined, undefined, [{ ...reply, metadata: undefined }], 1, 1);
  expect((await store.usage(session.id)).total.messages).toBe(0);
  expect(await store.prompt(session.id, "input")).toBe("Ask");
});
