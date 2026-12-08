import { validateUIMessages } from "ai";
import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { dataSchemas, metadataSchema } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";
import { usageOf } from "../conversation/usage";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);

test("a selected model's native effort levels take precedence over a stored preference", async () => {
  const harness = echoHarnesses["claude-code"].harness;
  const host = createHost("model-effort", "desk", {
    ...echoHarnesses,
    "claude-code": { harness: { ...harness, supportsEffort: true, models: async () => [{ id: "limited", label: "Limited", effortLevels: ["low"] }] } },
  });
  const id = await host.createSession("/work");
  await host.setModel(id, "limited");
  await host.setEffort(id, "high");
  await host.models("claude-code", true);
  await host.send(id, "/exit");
  const chat = host.chat(id);
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  expect(chat.messages.at(-1)?.metadata?.effort).toBe("provider-default");
  await host.removeSession(id);
});

test("a finished turn's usage, cost, model and duration are in its reply's metadata, on the host, its mirrors and from history", async () => {
  const host = createHost("desk", "desk", {
    ...echoHarnesses,
    "claude-code": { harness: { ...echoHarnesses["claude-code"].harness, supportsEffort: true } },
  });
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  await remote.setModel(id, "opus");
  await remote.setEffort(id, "high");
  const chat = remote.chat(id);
  await remote.send(id, "hi");
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false);
  // Until the turn finishes its reply has its settings, not yet its usage.
  expect(chat.messages[1].metadata?.usage).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await remote.approve(id, "a", true);
  await until(() => chat.status === "ready" && host.chat(id).status === "ready");

  const metadata = host.chat(id).messages[1].metadata;
  expect(metadata).toMatchObject({
    harness: "claude-code",
    model: "opus",
    requestedModel: "opus",
    reportedModel: "opus",
    effort: "high",
    usage: {
      inputTokens: 11_200,
      inputTokenDetails: { noCacheTokens: 9_200, cacheReadTokens: 2_000, cacheWriteTokens: 0 },
      outputTokens: 1_200,
      outputTokenDetails: { textTokens: 900, reasoningTokens: 300 },
      totalTokens: 12_400,
    },
    costUsd: 0.08,
    providerMetadata: { "claude-code": { costUsd: 0.08, numTurns: 1 } },
  });
  // From the prompt (its `createdAt`) to the end, the approval's wait included.
  expect(metadata?.durationMs).toBeGreaterThanOrEqual(1000);
  expect(chat.messages[1].metadata).toEqual(metadata);
  await remote.setEffort(id, "low");
  expect(chat.messages[1].metadata?.effort).toBe("high");

  // A mirror that opens the session later, and the messages saved and read back, have it too.
  const [again, back] = loopback();
  serve(host, again, admit);
  const late = (await connect(back, "token")).chat(id);
  await until(() => late.messages.length === 2);
  expect(late.messages[1].metadata).toEqual(metadata);
  const reloaded = await validateUIMessages({ messages: JSON.parse(JSON.stringify(late.messages)), metadataSchema, dataSchemas });
  expect(reloaded[1].metadata).toEqual(metadata);

  expect(usageOf(metadata, (model) => (model === "opus" ? "Opus 5.5" : model))?.line).toBe("12.4k tokens · $0.08 · Opus 5.5 · 1s");
});

test("provider metadata retains known fields and JSON from other adapters", () => {
  const metadata = {
    harness: "example-acp",
    requestedModel: "alias",
    reportedModel: "model-revision",
    effort: "high",
    usage: { inputTokens: 12, raw: { nativeCounter: 8 } },
    providerMetadata: {
      "example-acp": { requestId: "call-1", details: { duration: 4 } },
      "claude-code": { modelId: "opus", sessionModelUsage: { opus: { inputTokens: 11, cacheReadInputTokens: 7 } } },
    },
  };
  expect(metadataSchema.parse(JSON.parse(JSON.stringify(metadata)))).toEqual(metadata);
});
