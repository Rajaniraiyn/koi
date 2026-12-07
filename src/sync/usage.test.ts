import { validateUIMessages } from "ai";
import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { dataSchemas, metadataSchema } from "../host/messages";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";
import { usageOf } from "../conversation/usage";

const admit: Admit = (secret) => (secret === "424242" || secret === "token" ? "token" : undefined);

test("a finished turn's usage, cost, model and duration are in its reply's metadata, on the host, its mirrors and from history", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  await remote.setModel(id, "opus");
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
    model: "opus",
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
