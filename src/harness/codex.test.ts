import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { tool } from "ai";
import { z } from "zod";
import type { SandboxSession } from "./sandbox";
import { expect, test } from "nsh/test";
import { createCodex } from "./codex";
import { completed, started, toolResult } from "./codex-items";
import { codexExited } from "./codex-server";
import { isQuestionEvent, isSubagentEvent } from "./define";
import { harnessTransport } from "../host/transport";
import { contractSnapshot, stubDelegation } from "../host/delegate/testing";
import { delegationInstructions, delegationTools } from "../host/delegate/tools";
import { toolSpecs } from "../host/tools";
import { until } from "../sync/testing";

type Message = { id?: number; method?: string; params?: any; result?: any; error?: { message: string } };

/**
 * A sandbox whose `codex app-server` is `serve`: it gets each JSON-RPC message and sends with `send`. `exit` ends the
 * running server, as one that crashed or was killed; the next spawn is a new one (`spawned` counts them).
 */
function fakeAppServer(serve: (message: Message, send: (message: Message) => void) => void) {
  const encoder = new TextEncoder();
  let latest!: ReadableStreamDefaultController<Uint8Array>;
  const received: Message[] = [];
  const commands: string[] = [];
  let spawned = 0;
  const spawn = async ({ command }: { command: string }) => {
    let output!: ReadableStreamDefaultController<Uint8Array>;
    const send = (message: Message) => output.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
    const decoder = new TextDecoder();
    let buffer = "";
    spawned++;
    commands.push(command);
    return {
      stdout: new ReadableStream<Uint8Array>({ start: (controller) => void (latest = output = controller) }),
      stderr: new ReadableStream<Uint8Array>(),
      stdin: new WritableStream<Uint8Array>({
        write(bytes) {
          const lines = (buffer + decoder.decode(bytes)).split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines.filter(Boolean)) {
            const message: Message = JSON.parse(line);
            received.push(message);
            serve(message, send);
          }
        },
      }),
      wait: () => new Promise<{ exitCode: number }>(() => {}),
      kill: async () => {},
    };
  };
  return {
    sandbox: { spawn } as unknown as SandboxSession,
    received,
    commands,
    get spawned() {
      return spawned;
    },
    exit: () => latest.close(),
  };
}

const usage = (n: number) => ({ totalTokens: 3 * n, inputTokens: 2 * n, cachedInputTokens: n, cacheWriteInputTokens: 0, outputTokens: n, reasoningOutputTokens: 0 });

/** Answers a thread and runs one turn: a message, a command that asks for approval, and two model calls' usage (one update repeated). */
function oneTurn(message: Message, send: (message: Message) => void) {
  const threadId = "th1";
  const at = { threadId, turnId: "tu1" };
  const command = { type: "commandExecution", id: "c1", command: "ls", cwd: "/w", commandActions: [], status: "inProgress", aggregatedOutput: null, exitCode: null };
  if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3 (linux)" } });
  if (message.method === "thread/start" || message.method === "thread/resume") send({ id: message.id, result: { thread: { id: message.params.threadId ?? threadId, name: "Fix login" }, model: "gpt-x" } });
  if (message.method === "turn/start") {
    send({ id: message.id, result: { turn: { id: "tu1" } } });
    send({ method: "item/agentMessage/delta", params: { ...at, itemId: "m1", delta: "Hi" } });
    send({ method: "item/completed", params: { ...at, item: { type: "agentMessage", id: "m1", text: "Hi" } } });
    send({ method: "item/started", params: { ...at, item: command } });
    send({ method: "item/commandExecution/requestApproval", id: 100, params: { ...at, itemId: "c1" } });
  }
  if (message.id === 100) {
    send({ method: "item/completed", params: { ...at, item: { ...command, status: "completed", aggregatedOutput: "a\n", exitCode: 0 } } });
    send({ method: "thread/tokenUsage/updated", params: { ...at, tokenUsage: { total: usage(1), last: usage(1) } } });
    send({ method: "thread/tokenUsage/updated", params: { ...at, tokenUsage: { total: usage(1), last: usage(1) } } });
    send({ method: "thread/tokenUsage/updated", params: { ...at, tokenUsage: { total: usage(3), last: usage(2) } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: "tu1", status: "completed", error: null } } });
  }
}

const start = (sandbox: SandboxSession) => ({ sessionId: "s", sandboxSession: sandbox, sessionWorkDir: "/w" });

test("Codex narrows a command approval to its available actions and sends native cancellation", async () => {
  const { sandbox, received } = fakeAppServer((message, send) => oneTurn(message, (event) => {
    send(event.method === "item/commandExecution/requestApproval"
      ? { ...event, params: { ...event.params, availableDecisions: ["accept", "cancel"], reason: "Network access" } } : event);
  }));
  const transport = harnessTransport(createCodex(), start(sandbox), { settings: () => ({}), onTitle() {}, onTurn() {} });
  const stream = await transport.sendMessages({ chatId: "s", trigger: "submit-message", messageId: undefined, abortSignal: undefined, messages: [
    { id: "u", role: "user", parts: [{ type: "text", text: "Continue" }] },
  ] });
  await stream.pipeTo(new WritableStream({
    async write(chunk) {
      if (chunk.type !== "tool-approval-request") return;
      expect(chunk.approvalDescriptor).toEqual({ decisions: ["allow", "deny"], cancel: true });
      expect(chunk.reason).toBe("Network access");
      await transport.approve(chunk.approvalId, "allow-session");
      expect(received.find((message) => message.id === 100)).toBeUndefined();
      await transport.approve(chunk.approvalId, "deny");
    },
  }));
  expect(received.find((message) => message.id === 100)?.result).toEqual({ decision: "cancel" });
  transport.close();
});

test("native image tools stream image references and keep embedded image data out of the transcript", () => {
  const image = { type: "imageGeneration", id: "img", status: "completed", revisedPrompt: "A red kite", failure: null,
    savedPath: "/w/kite.png", generationId: "gen", result: "base64 data" } as const;
  const parts: HarnessV1StreamPart[] = [];
  started(image, (part) => parts.push(part));
  completed(image, (part) => parts.push(part));
  expect(parts).toMatchObject([
    { type: "tool-call", toolCallId: "img", toolName: "imageGeneration", providerExecuted: true },
    { type: "tool-result", toolCallId: "img", toolName: "imageGeneration", result: { savedPath: "/w/kite.png", generationId: "gen", revisedPrompt: "A red kite" } },
  ]);
  expect(JSON.stringify(parts)).not.toContain("base64 data");
  expect(toolResult({ type: "imageView", id: "read", path: "/w/kite.png" })).toEqual({ result: { path: "/w/kite.png" }, isError: false });
});

test("Codex uses the configured endpoint and refuses a question request that asks nothing, with no approval", async () => {
  const { sandbox, commands, received } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: {} });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1" } } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ id: 90, method: "item/tool/requestUserInput", params: { threadId: "th1", turnId: "tu1", itemId: "q1", questions: [], isBlocking: true, autoResolutionMs: null } });
    }
    if (message.id === 90) send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed" } } });
  });
  const session = await createCodex().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({
    prompt: "Continue", tools: [], skills: [], options: { apiBaseURL: "https://gateway.example.test/v1" }, emit: (part) => parts.push(part),
  });
  await control.done;
  expect(commands[0]).toContain("-c features.apps=false -c features.browser_use=false -c features.image_generation=false");
  expect(commands[0]).toContain('openai_base_url="https://gateway.example.test/v1"');
  expect(received.find((message) => message.id === 90)?.error?.message).toContain("no questions");
  expect(parts.some((part) => part.type === "tool-approval-request")).toBe(false);
  await session.doStop();
});

for (const decision of ["allow", "deny", "stop"] as const) test(`Codex handles a registered host tool when the user chooses ${decision}`, async () => {
  const at = { threadId: "th1", turnId: "tu1" };
  const args = { label: "docs" };
  const abort = new AbortController();
  let markReplied!: () => void;
  const replied = new Promise<void>((resolve) => { markReplied = resolve; });
  let ran = 0;
  const { sandbox, received } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/0.174.0" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: at.threadId }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: at.turnId } } });
      send({ method: "item/started", params: { ...at, item: { type: "dynamicToolCall", id: "call1", tool: "koi_example", arguments: args } } });
      for (const id of [90, 91]) send({ id, method: "item/tool/call", params: { ...at, callId: "call1", namespace: null, tool: "koi_example", arguments: args, supportedResultFormat: "structuredContent" } });
    }
    if (message.id === 91 && (message.result || message.error)) {
      markReplied();
      send({ method: "item/completed", params: { ...at, item: { type: "dynamicToolCall", id: "call1", tool: "koi_example", arguments: args, success: true } } });
      send({ method: "turn/completed", params: { threadId: at.threadId, turn: { id: at.turnId, status: "completed" } } });
    }
    if (message.method === "turn/interrupt") send({ id: message.id, result: {} });
  });
  const transport = harnessTransport(createCodex(), start(sandbox), {
    settings: () => ({}), onTitle() {}, onTurn() {},
    tools: () => ({
      koi_example: tool({
        description: "Return a workspace label.",
        inputSchema: z.strictObject({ label: z.string() }),
        outputSchema: z.object({ label: z.string() }),
        needsApproval: true,
        execute: async ({ label }) => { ran++; return { label }; },
        toModelOutput: ({ output }) => ({ type: "json", value: { acceptedLabel: output.label } }),
      }),
    }),
  });
  const stream = await transport.sendMessages({ chatId: "s", trigger: "submit-message", messageId: undefined, abortSignal: abort.signal, messages: [
    { id: "u", role: "user", parts: [{ type: "text", text: "Inspect the workspace" }] },
  ] });
  const reader = stream.getReader();
  const seen = [];
  for (let next; !(next = await reader.read()).done;) {
    const chunk = next.value;
    seen.push(chunk);
    if (chunk.type === "tool-approval-request") {
      expect(ran).toBe(0);
      if (decision === "stop") abort.abort();
      else await transport.approve(chunk.approvalId, decision);
    }
  }
  let replyTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([replied, new Promise<never>((_, reject) => {
      replyTimeout = setTimeout(() => reject(new Error(`Missing tool replies: ${received.map(({ id, method }) => method ?? id).join(", ")}`)), 1000);
    })]);
  } finally {
    clearTimeout(replyTimeout);
  }
  expect(received.find((message) => message.method === "thread/start")?.params.dynamicTools).toMatchObject([
    { type: "function", name: "koi_example", inputSchema: { type: "object", required: ["label"] } },
  ]);
  const response = decision === "allow" ? { structuredContent: { acceptedLabel: "docs" }, success: true }
    : { contentItems: [{ type: "inputText", text: decision === "deny" ? "Denied by the user." : "The turn ended." }], success: false };
  const replies = received.filter(({ id }) => id === 90 || id === 91);
  expect(replies).toHaveLength(2);
  for (const reply of replies) {
    // A request arriving after the interrupt gets a protocol error instead of a tool result.
    if (decision === "stop" && reply.error) expect(reply.error.message).toMatch(/stopped|unavailable|no registered/);
    else expect(reply.result).toEqual(response);
  }
  expect(ran).toBe(decision === "allow" ? 1 : 0);
  expect(seen.filter(({ type }) => type === "tool-input-available")).toMatchObject([
    { toolCallId: "call1", toolName: "koi_example", input: args, providerExecuted: false },
  ]);
  expect(seen.filter(({ type }) => type === "tool-output-available")).toMatchObject(decision === "allow"
    ? [{ toolCallId: "call1", output: { label: "docs" }, providerExecuted: false }]
    : []);
  if (decision === "deny") expect(seen).toContainEqual({ type: "tool-output-denied", toolCallId: "call1" });
  if (decision === "stop") expect(seen).toContainEqual({ type: "abort" });
  transport.close();
});

test("a Codex turn streams its items as harness parts, asks for approval, and sums the turn's usage", async () => {
  const { sandbox, received } = fakeAppServer(oneTurn);
  const session = await createCodex().doStart(start(sandbox));
  const titles: string[] = [];
  session.observeTitle((title) => titles.push(title));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ prompt: "list files", effort: "high", options: { reasoningSummary: "concise", serviceTier: "priority" }, tools: [], skills: [], emit: (part) => parts.push(part) });
  while (!parts.some((part) => part.type === "tool-approval-request")) await new Promise((resolve) => setTimeout(resolve, 1));
  await control.submitToolApproval({ approvalId: "100", approved: true, session: true });
  await control.done;

  expect(titles).toEqual(["Fix login"]);
  expect(received.find((message) => message.method === "turn/start")?.params).toMatchObject({
    input: [{ type: "text", text: "list files", text_elements: [] }],
    effort: "high",
    summary: "concise",
    serviceTierForTurn: "priority",
  });
  expect(received.find((message) => message.id === 100)?.result).toEqual({ decision: "acceptForSession" });
  expect(parts.map((part) => part.type)).toEqual([
    "stream-start", "text-start", "text-delta", "text-end", "tool-call", "tool-approval-request", "tool-result", "finish-step", "finish",
  ]);
  expect(parts.find((part) => part.type === "tool-call")).toEqual({
    type: "tool-call", toolCallId: "c1", toolName: "bash", nativeName: "shell", dynamic: false, input: JSON.stringify({ command: "ls", cwd: "/w", commandActions: [] }), providerExecuted: true,
  });
  expect(parts.find((part) => part.type === "tool-result")).toMatchObject({ toolName: "bash", result: { output: "a\n", exitCode: 0, status: "completed" }, isError: false });
  expect(parts.at(-1)).toEqual({
    type: "finish",
    finishReason: { unified: "stop", raw: "completed" },
    totalUsage: {
      inputTokens: { total: 6, noCache: 3, cacheRead: 3, cacheWrite: 0 },
      outputTokens: { total: 3, text: 3, reasoning: 0 },
      raw: usage(3),
    },
    // The context is the main thread's last model call (`last`), what the next one sends again.
    harnessMetadata: { codex: { threadId: "th1", turnId: "tu1", context: { tokens: 6 } } },
  });

  const state = await session.doStop();
  expect(state.data).toEqual({ threadId: "th1" });
});

test("a stopped Codex session resumes its thread with thread/resume", async () => {
  const { sandbox, received } = fakeAppServer(oneTurn);
  const resumeFrom = { type: "resume-session", harnessId: "codex", specificationVersion: "harness-v1", data: { threadId: "th9" } } as const;
  const session = await createCodex().doStart({ ...start(sandbox), resumeFrom });
  expect(session.isResume).toBe(true);
  void session.doPromptTurn({ prompt: "again", tools: [], skills: [], emit: () => {} });
  while (!received.some((message) => message.method === "turn/start")) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(received.find((message) => message.method === "thread/resume")?.params).toMatchObject({ threadId: "th9", excludeTurns: true });
  expect(received.some((message) => message.method === "thread/start")).toBe(false);
  expect(received.find((message) => message.method === "turn/start")?.params.threadId).toBe("th9");
  await session.doDestroy();
});

test("Codex lists every page of its visible models and preserves native input modalities", async () => {
  const pages: Record<string, { data: object[]; nextCursor: string | null }> = {
    first: { data: [{ model: "a", displayName: "A", description: "", hidden: false, isDefault: true, inputModalities: ["text", "image"] }], nextCursor: "2" },
    "2": { data: [{ model: "b", displayName: "B", description: "", hidden: true, isDefault: false }, { model: "c", displayName: "C", description: "", hidden: false, isDefault: false }], nextCursor: null },
  };
  const { sandbox } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "model/list") send({ id: message.id, result: pages[message.params.cursor ?? "first"] });
  });
  const models = await createCodex().models(sandbox);
  expect(models.map((model) => model.id)).toEqual(["a", "c"]);
  expect(models[0].inputModalities).toEqual(["text", "image"]);
  expect(models[1].inputModalities).toBeUndefined();
});

const command = (status: "completed" | "failed" | "declined", aggregatedOutput: string | null, exitCode: number | null) => ({
  type: "commandExecution" as const, id: "c", command: "make", cwd: "/w", pluginId: null, scriptPath: null, processId: null, source: "agent" as const, status, commandActions: [], aggregatedOutput, exitCode, durationMs: 1,
});

test("a Codex command that failed ran: its output, exit code and status; only a declined one is an error", () => {
  expect(toolResult(command("failed", "# tsllvm\n", 2))).toEqual({ result: { output: "# tsllvm\n", exitCode: 2, status: "failed" }, isError: false });
  expect(toolResult(command("declined", null, null))).toEqual({ result: "Declined", isError: true });
});

test("Codex's other failures are short messages, and an MCP result is its content", () => {
  expect(toolResult({ type: "fileChange", id: "f", changes: [], status: "failed" })).toEqual({ result: "The patch did not apply", isError: true });
  const mcp = { type: "mcpToolCall" as const, id: "m", server: "docs", environmentId: null, tool: "lookup", arguments: {}, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: null, durationMs: 1 };
  expect(toolResult({ ...mcp, status: "failed", result: null, error: { message: "Connection closed" } })).toEqual({ result: "Connection closed", isError: true });
  const content = [{ type: "text", text: "hi" }];
  expect(toolResult({ ...mcp, status: "completed", result: { content, structuredContent: { a: 1 }, _meta: null }, error: null })).toEqual({ result: content, isError: false });
  const dynamic = { type: "dynamicToolCall" as const, id: "d", namespace: null, tool: "t", arguments: {}, durationMs: 1 };
  expect(toolResult({ ...dynamic, status: "completed", contentItems: [{ type: "inputText", text: "done" }], success: true })).toEqual({ result: "done", isError: false });
  expect(toolResult({ ...dynamic, status: "failed", contentItems: null, success: false })).toEqual({ result: "The tool failed", isError: true });
});

test("Codex's plan updates are update_plan calls, and a proposed plan is its words", async () => {
  const at = { threadId: "th1", turnId: "tu1" };
  const { sandbox } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "turn/plan/updated", params: { ...at, explanation: null, plan: [{ step: "Fix it", status: "inProgress" }] } });
      send({ method: "item/completed", params: { ...at, item: { type: "plan", id: "p1", text: "1. Fix it" } } });
      send({ method: "item/completed", params: { ...at, item: command("failed", "boom\n", 2) } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed", error: null } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn({ prompt: "plan", tools: [], skills: [], emit: (part) => parts.push(part) })).done;
  expect(parts.find((part) => part.type === "tool-call")).toMatchObject({ toolCallId: "plan:tu1:1", toolName: "update_plan", input: JSON.stringify({ explanation: null, plan: [{ step: "Fix it", status: "inProgress" }] }) });
  expect(parts.filter((part) => part.type === "text-delta")).toEqual([{ type: "text-delta", id: "p1", delta: "1. Fix it" }]);
  expect(parts.find((part) => part.type === "tool-result" && part.toolName === "bash")).toMatchObject({ result: { output: "boom\n", exitCode: 2, status: "failed" }, isError: false });
  await session.doDestroy();
});

test("an agent Codex spawns is a spawnAgent call, its thread's items steps under it, its turn's end its run's", async () => {
  const at = { threadId: "th1", turnId: "tu1" };
  const child = { threadId: "th2", turnId: "tu2" };
  const spawn = { type: "collabAgentToolCall", id: "sp1", tool: "spawnAgent", senderThreadId: "th1", prompt: "Check the tests", model: "gpt-x", reasoningEffort: null, agentsStates: {} };
  const { sandbox } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "item/started", params: { ...at, item: { ...spawn, status: "inProgress", receiverThreadIds: [] } } });
      // Its thread starts before the spawn says which it is.
      send({ method: "thread/started", params: { thread: { id: "th2", parentThreadId: "th1", agentNickname: "tester", agentRole: null } } });
      send({ method: "item/agentMessage/delta", params: { ...child, itemId: "m2", delta: "All pass." } });
      send({ method: "item/completed", params: { ...child, item: { type: "agentMessage", id: "m2", text: "All pass." } } });
      send({ method: "item/started", params: { ...child, item: command("completed", null, null) } });
      send({ method: "item/commandExecution/requestApproval", id: 200, params: { ...child, itemId: "c" } });
    }
    if (message.id === 200) {
      send({ method: "item/completed", params: { ...child, item: command("completed", "ok\n", 0) } });
      send({ method: "item/completed", params: { ...at, item: { ...spawn, status: "completed", receiverThreadIds: ["th2"] } } });
      send({ method: "turn/completed", params: { threadId: "th2", turn: { id: "tu2", status: "completed", error: null } } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed", error: null } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ prompt: "spawn", tools: [], skills: [], emit: (part) => parts.push(part) });
  while (!parts.some((part) => part.type === "tool-approval-request")) await new Promise((resolve) => setTimeout(resolve, 1));
  await control.submitToolApproval({ approvalId: "200", approved: true });
  await control.done;
  const parent = (part: HarnessV1StreamPart) => ("providerMetadata" in part ? part.providerMetadata : "harnessMetadata" in part ? part.harnessMetadata : undefined)?.koi?.parentToolCallId;
  expect(parts.filter((part) => part.type !== "raw").map((part) => `${part.type}${parent(part) ? ` < ${parent(part)}` : ""}`)).toEqual([
    "stream-start", "tool-call", "text-start < sp1", "text-delta < sp1", "text-end < sp1", "tool-call < sp1", "tool-approval-request", "tool-result < sp1", "tool-result", "finish-step", "finish",
  ]);
  expect(parts.find((part) => part.type === "tool-call")).toMatchObject({ toolCallId: "sp1", toolName: "spawnAgent" });
  const runs = parts.flatMap((part) => (part.type === "raw" ? [part.rawValue] : []));
  expect(runs).toEqual([
    { type: "koi-subagent", toolCallId: "sp1", status: "running", prompt: "Check the tests", model: "gpt-x" },
    { type: "koi-subagent", toolCallId: "sp1", description: "tester" },
    { type: "koi-subagent", toolCallId: "sp1", status: "done", result: "All pass.", error: undefined },
  ]);
  await session.doDestroy();
});

test("a stopped Codex turn ends at once and what Codex still sends of it is dropped; a failed turn always says why", async () => {
  let turns = 0;
  const { sandbox, received } = fakeAppServer((message, send) => {
    const threadId = "th1";
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: threadId, name: null }, model: "gpt-x" } });
    if (message.method === "turn/interrupt") send({ id: message.id, result: {} });
    if (message.method !== "turn/start") return;
    const turnId = `tu${++turns}`;
    send({ id: message.id, result: { turn: { id: turnId } } });
    if (turns === 1) return send({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "m1", delta: "Hi" } });
    // The first turn's late news, then the second's failure without an error.
    send({ method: "item/agentMessage/delta", params: { threadId, turnId: "tu1", itemId: "m1", delta: " late" } });
    send({ method: "turn/completed", params: { threadId, turn: { id: "tu1", status: "interrupted", error: null } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: null } } });
  });
  const session = await createCodex().doStart(start(sandbox));
  const first: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const stopped = await session.doPromptTurn({ prompt: "one", tools: [], skills: [], abortSignal: stop.signal, emit: (part) => first.push(part) });
  while (!first.some((part) => part.type === "text-delta")) await new Promise((resolve) => setTimeout(resolve, 1));
  stop.abort();
  await stopped.done;
  expect(first.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "interrupted" } });
  expect(received.some((message) => message.method === "turn/interrupt" && message.params.turnId === "tu1")).toBe(true);

  const second: HarnessV1StreamPart[] = [];
  const failed = await session.doPromptTurn({ prompt: "two", tools: [], skills: [], emit: (part) => second.push(part) });
  await failed.done;
  expect(first.filter((part) => part.type === "text-delta").length).toBe(1);
  expect(second.map((part) => part.type)).toEqual(["stream-start", "error", "finish-step", "finish"]);
  expect(second.at(-1)).toMatchObject({ finishReason: { unified: "error", raw: "failed" } });
});

/** A server whose turns hang until told: `steer` answers each `turn/steer` (the turn's id with its steer's), `turn/interrupt` is answered, never followed by news. */
function steerServer(steer: (message: Message, send: (message: Message) => void) => void) {
  let turns = 0;
  return (message: Message, send: (message: Message) => void) => {
    const threadId = "th1";
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: threadId, name: null }, model: "gpt-x" } });
    if (message.method === "turn/interrupt") send({ id: message.id, result: {} });
    if (message.method === "turn/start") {
      const turnId = `tu${++turns}`;
      send({ id: message.id, result: { turn: { id: turnId } } });
      if (message.params.input[0].text === "finish") send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed", error: null } } });
    }
    if (message.method === "turn/steer") steer(message, send);
  };
}

const settled = (promise: PromiseLike<void>) =>
  Promise.race([Promise.resolve(promise).then(() => "taken", () => "refused"), new Promise<string>((resolve) => setTimeout(() => resolve("pending"), 50))]);

test("a steer Codex refuses, or a stopped turn never read, is refused (back to the user); a completed turn takes in a steer it accepted", async () => {
  const { sandbox } = fakeAppServer(
    steerServer((message, send) => {
      if (message.params.input[0].text === "refuse") send({ id: message.id, error: { message: "no active turn" } });
      else send({ id: message.id, result: { turnId: message.params.expectedTurnId } });
    }),
  );
  const session = await createCodex().doStart(start(sandbox));
  const prompt = (text: string, abortSignal?: AbortSignal) => session.doPromptTurn({ prompt: text, tools: [], skills: [], abortSignal, emit: () => {} });

  // Codex answers an error: not delivered.
  const first = await prompt("one");
  expect(await settled(first.submitUserMessage?.("refuse") ?? Promise.resolve())).toBe("refused");

  // Accepted, never reported, then the turn is stopped: Codex drops it, so it is refused (not left hanging).
  const stop = new AbortController();
  const second = await prompt("two", stop.signal);
  const unread = second.submitUserMessage?.("late") ?? Promise.resolve();
  expect(await settled(unread)).toBe("pending");
  stop.abort();
  expect(await settled(unread)).toBe("refused");
  await second.done;

  // A steer sent to the stopped turn is refused at once, and the next turn does not resolve the stale ones.
  expect(await settled(second.submitUserMessage?.("after") ?? Promise.resolve())).toBe("refused");
  await (await prompt("finish")).done;
  expect(await settled(unread)).toBe("refused");

  // A completed turn took in the steer it accepted but never reported.
  const completing = fakeAppServer(
    steerServer((message, send) => {
      send({ id: message.id, result: { turnId: message.params.expectedTurnId } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: message.params.expectedTurnId, status: "completed", error: null } } });
    }),
  );
  const other = await createCodex().doStart(start(completing.sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const third = await other.doPromptTurn({ prompt: "three", tools: [], skills: [], emit: (part) => parts.push(part) });
  expect(await settled(third.submitUserMessage?.("more") ?? Promise.resolve())).toBe("taken");
  await third.done;
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
});

test("a steer's images go to Codex in its turn/steer input, as a prompt's do", async () => {
  const inputs: unknown[] = [];
  const { sandbox } = fakeAppServer(
    steerServer((message, send) => {
      inputs.push(message.params.input);
      send({ id: message.id, result: { turnId: message.params.expectedTurnId } });
    }),
  );
  const session = await createCodex().doStart(start(sandbox));
  const control = await session.doPromptTurn({ prompt: "one", tools: [], skills: [], emit: () => {} });
  void control.submitUserMessage?.({ role: "user", content: [{ type: "text", text: "like this" }, { type: "image", image: "data:image/png;base64,iVBORw0KGgo=", mediaType: "image/png" }] });
  await until(() => inputs.length === 1);
  expect(inputs[0]).toEqual([{ type: "text", text: "like this", text_elements: [] }, { type: "image", url: "data:image/png;base64,iVBORw0KGgo=" }]);
});

/** A server that runs every turn to its end at once, its threads numbered; `saved` says whether `thread/resume` finds one. */
function finishingServer(saved: (threadId: string) => boolean) {
  let threads = 0;
  return (message: Message, send: (message: Message) => void) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: `th${++threads}`, name: null }, model: "gpt-x" } });
    if (message.method === "thread/resume") {
      const { threadId } = message.params;
      if (saved(threadId)) send({ id: message.id, result: { thread: { id: threadId, name: null }, model: "gpt-x" } });
      else send({ id: message.id, error: { message: `no rollout found for thread id ${threadId}` } });
    }
    if (message.method === "turn/start") {
      const turnId = `tu${message.id}`;
      send({ id: message.id, result: { turn: { id: turnId } } });
      if (message.params.input[0].text !== "hang") send({ method: "turn/completed", params: { threadId: message.params.threadId, turn: { id: turnId, status: "completed", error: null } } });
    }
  };
}

const run = async (session: Awaited<ReturnType<ReturnType<typeof createCodex>["doStart"]>>, prompt: string) => {
  const parts: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn({ prompt, tools: [], skills: [], emit: (part) => parts.push(part) })).done;
  return parts;
};
const turnStarts = (received: Message[]) => received.filter((message) => message.method === "turn/start").map((message) => message.params.threadId);

test("Codex feature settings are shared by discovery and resume without rejoining an old in-memory thread", async () => {
  const serve = finishingServer(() => true);
  const { sandbox, commands, received } = fakeAppServer((message, send) => {
    if (message.method === "model/list") return send({ id: message.id, result: { data: [] } });
    if (message.method === "thread/unsubscribe") return send({ id: message.id, result: { status: "unsubscribed" } });
    serve(message, send);
  });
  const codex = createCodex();
  const session = await codex.doStart(start(sandbox));
  try {
    await run(session, "Default policy");
    const enabled = { appConnectors: true, browserUse: true, imageGeneration: true };
    await codex.models(sandbox, "/w", enabled);
    await (await session.doPromptTurn({ prompt: "Enabled", tools: [], skills: [], emit: () => {}, options: enabled })).done;
    expect(commands.length).toBe(2);
    expect(commands[1]).toContain("-c features.apps=true -c features.browser_use=true -c features.image_generation=true");

    await run(session, "Back to default");
    expect(commands.length).toBe(3);
    expect(commands[2]).toBe(commands[0]);
    expect(turnStarts(received)).toEqual(["th1", "th1", "th1"]);
    expect(received.filter((message) => message.method === "thread/resume").length).toBe(2);
  } finally {
    await session.doDestroy();
  }
});

test("an app-server that exits fails the turn it ran with a clear message; the next turn starts a new server and resumes the thread", async () => {
  const server = fakeAppServer(finishingServer(() => true));
  const session = await createCodex().doStart(start(server.sandbox));
  await run(session, "one");
  const parts: HarnessV1StreamPart[] = [];
  const hanging = await session.doPromptTurn({ prompt: "hang", tools: [], skills: [], emit: (part) => parts.push(part) });
  server.exit();
  await hanging.done;
  expect(parts.find((part) => part.type === "error")).toMatchObject({ error: new Error(codexExited) });
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "error" } });

  expect((await run(session, "two")).at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(server.spawned).toBe(2);
  expect(server.received.filter((message) => message.method === "thread/resume").map((message) => message.params.threadId)).toEqual(["th1"]);
  expect(turnStarts(server.received)).toEqual(["th1", "th1", "th1"]);
  await session.doDestroy();
});

test("a thread Codex never saved starts afresh on the new server, and its first turn says so", async () => {
  const server = fakeAppServer(finishingServer(() => false));
  const session = await createCodex().doStart(start(server.sandbox));
  const parts: HarnessV1StreamPart[] = [];
  void session.doPromptTurn({ prompt: "hang", tools: [], skills: [], emit: (part) => parts.push(part) });
  while (!parts.some((part) => part.type === "stream-start")) await new Promise((resolve) => setTimeout(resolve, 1));
  server.exit();
  while (!parts.some((part) => part.type === "finish")) await new Promise((resolve) => setTimeout(resolve, 1));

  const again = await run(session, "again");
  expect(again[0]).toMatchObject({ type: "stream-start", warnings: [{ type: "other", message: "Codex had not saved this conversation before it stopped: it starts afresh." }] });
  expect(again.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(turnStarts(server.received)).toEqual(["th1", "th2"]);
  expect((await session.doStop()).data).toEqual({ threadId: "th2" });
});

test("a thread the server no longer has loaded is resumed for the turn, which no error interrupts", async () => {
  let loaded = true;
  const serve = finishingServer(() => true);
  const server = fakeAppServer((message, send) => {
    if (message.method === "turn/start" && !loaded) return send({ id: message.id, error: { message: `thread not found: ${message.params.threadId}` } });
    if (message.method === "thread/resume") loaded = true;
    serve(message, send);
  });
  const session = await createCodex().doStart(start(server.sandbox));
  await run(session, "one");
  loaded = false;
  const parts = await run(session, "two");
  expect(parts.map((part) => part.type)).toEqual(["stream-start", "finish-step", "finish"]);
  expect(server.spawned).toBe(1);
  expect(server.received.filter((message) => message.method === "thread/resume").length).toBe(1);
  await session.doDestroy();
});

test("an agent Codex spawned that outlives the turn goes on in the background: its run says so, and its news after it go out of turn", async () => {
  const at = { threadId: "th1", turnId: "tu1" };
  const child = { threadId: "th2", turnId: "tu2" };
  const spawn = { type: "collabAgentToolCall", id: "sp1", tool: "spawnAgent", senderThreadId: "th1", prompt: "Check the tests", model: "gpt-x", reasoningEffort: null, agentsStates: {} };
  let tell!: (message: Message) => void;
  const { sandbox } = fakeAppServer((message, send) => {
    tell = send;
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "item/completed", params: { ...at, item: { ...spawn, status: "completed", receiverThreadIds: ["th2"] } } });
      send({ method: "thread/started", params: { thread: { id: "th2", parentThreadId: "th1", agentNickname: "tester", agentRole: null } } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed", error: null } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const outside: HarnessV1StreamPart[] = [];
  session.observeUnprompted({ part: (part) => void outside.push(part), turn: () => undefined });
  const parts: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn({ prompt: "spawn", tools: [], skills: [], emit: (part) => parts.push(part) })).done;
  const runs = (from: HarnessV1StreamPart[]) => from.flatMap((part) => (part.type === "raw" && isSubagentEvent(part.rawValue) ? [part.rawValue] : []));
  expect(runs(parts).at(-1)).toEqual({ type: "koi-subagent", toolCallId: "sp1", background: true });
  expect(outside).toEqual([]);

  // After the turn ended: its words and its end.
  tell({ method: "item/completed", params: { ...child, item: { type: "agentMessage", id: "m2", text: "All pass." } } });
  tell({ method: "turn/completed", params: { threadId: "th2", turn: { id: "tu2", status: "completed", error: null } } });
  while (!runs(outside).some((run) => run.status === "done")) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(outside.some((part) => part.type === "text-delta" && part.delta === "All pass.")).toBe(true);
  expect(runs(outside).at(-1)).toMatchObject({ toolCallId: "sp1", status: "done", result: "All pass." });
  await session.doDestroy();
});

test("what a spawned agent uses while its turn runs joins the turn's usage; after the turn, only its run's", async () => {
  const at = { threadId: "th1", turnId: "tu1" };
  const child = { threadId: "th2", turnId: "tu2" };
  const spawn = { type: "collabAgentToolCall", id: "sp1", tool: "spawnAgent", senderThreadId: "th1", prompt: "Check the tests", model: "gpt-x", reasoningEffort: null, agentsStates: {} };
  let tell!: (message: Message) => void;
  const { sandbox } = fakeAppServer((message, send) => {
    tell = send;
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "item/completed", params: { ...at, item: { ...spawn, status: "completed", receiverThreadIds: ["th2"] } } });
      // Each thread reports its own usage; the child's repeated update counts once.
      send({ method: "thread/tokenUsage/updated", params: { ...child, tokenUsage: { total: usage(1), last: usage(1) } } });
      send({ method: "thread/tokenUsage/updated", params: { ...child, tokenUsage: { total: usage(1), last: usage(1) } } });
      send({ method: "thread/tokenUsage/updated", params: { ...at, tokenUsage: { total: usage(1), last: usage(1) } } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed", error: null } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const outside: HarnessV1StreamPart[] = [];
  session.observeUnprompted({ part: (part) => void outside.push(part), turn: () => undefined });
  const parts: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn({ prompt: "spawn", tools: [], skills: [], emit: (part) => parts.push(part) })).done;
  expect(parts.at(-1)).toMatchObject({ type: "finish", totalUsage: { raw: usage(2) } });
  const runs = (from: HarnessV1StreamPart[]) => from.flatMap((part) => (part.type === "raw" && isSubagentEvent(part.rawValue) ? [part.rawValue] : []));
  expect(runs(parts).find((run) => run.usage)).toMatchObject({ usage: { totalTokens: 3 } });

  // Its run goes on after the turn: what it uses then is its run's count alone.
  tell({ method: "thread/tokenUsage/updated", params: { ...child, tokenUsage: { total: usage(3), last: usage(2) } } });
  while (!runs(outside).some((run) => run.usage)) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(runs(outside).at(-1)).toMatchObject({ toolCallId: "sp1", usage: { totalTokens: 9 } });
  await session.doDestroy();
});

test("a turn Codex starts on the main thread by itself is an autonomous turn of the host's; with no host to take it, it is dropped", async () => {
  const at = { threadId: "th1", turnId: "tu9" };
  let tell!: (message: Message) => void;
  const { sandbox, received } = fakeAppServer((message, send) => {
    tell = send;
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed", error: null } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  await (await session.doPromptTurn({ prompt: "hi", tools: [], skills: [], emit: () => {} })).done;
  const says = (id: string, text: string) => {
    tell({ method: "item/agentMessage/delta", params: { ...at, itemId: id, delta: text } });
    tell({ method: "item/completed", params: { ...at, item: { type: "agentMessage", id, text } } });
  };

  // Nobody observes: dropped, and nothing breaks.
  tell({ method: "turn/started", params: { threadId: "th1", turn: { id: "tu8", status: "inProgress", error: null } } });
  says("m0", "unseen");
  tell({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu8", status: "completed", error: null } } });
  await new Promise((resolve) => setTimeout(resolve, 20));

  const parts: HarnessV1StreamPart[] = [];
  let driven = 0;
  let aborted: AbortSignal | undefined;
  session.observeUnprompted({
    part: () => {},
    turn: () => ({ emit: (part) => void parts.push(part), abortSignal: (aborted = new AbortController().signal), drive: () => void driven++ }),
  });
  tell({ method: "turn/started", params: { threadId: "th1", turn: { id: "tu9", status: "inProgress", error: null } } });
  says("m1", "I have news.");
  tell({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu9", status: "completed", error: null } } });
  while (!parts.some((part) => part.type === "finish")) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(driven).toBe(1);
  expect(aborted?.aborted).toBe(false);
  expect(parts.some((part) => part.type === "text-delta" && part.delta === "unseen")).toBe(false);
  expect(parts.filter((part) => part.type === "text-delta").map((part) => part.type === "text-delta" ? part.delta : "")).toEqual(["I have news."]);
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(received.filter(({ method }) => method === "turn/start").length).toBe(1);
  await session.doDestroy();
});

/** A Codex turn that asks `questions` (request 90) and completes once the client has answered it. */
function questioning(questions: object[]) {
  return fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: {} });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1" } } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ id: 90, method: "item/tool/requestUserInput", params: { threadId: "th1", turnId: "tu1", itemId: "q1", questions, isBlocking: true, autoResolutionMs: null } });
    }
    if (message.id === 90) send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed" } } });
  });
}
const codexQuestionsAsked = [
  { id: "env", header: "Environment", question: "Where should it deploy?", isOther: true, isSecret: false, options: [{ label: "Staging", description: "The shared environment" }, { label: "Production", description: "" }] },
  { id: "note", header: "Note", question: "Anything to add?", isOther: false, isSecret: true, options: null },
];

/** Runs a turn that asks, and answers with `reply` once the question reaches the transport's stream. */
async function askedOnce(questions: object[], reply: Parameters<ReturnType<typeof harnessTransport>["answerQuestion"]>[1]) {
  const { sandbox, received } = questioning(questions);
  const transport = harnessTransport(createCodex(), start(sandbox), { settings: () => ({}), onTitle() {}, onTurn() {} });
  const stream = await transport.sendMessages({ chatId: "s", trigger: "submit-message", messageId: undefined, abortSignal: undefined, messages: [
    { id: "u", role: "user", parts: [{ type: "text", text: "Deploy" }] },
  ] });
  const seen: unknown[] = [];
  await stream.pipeTo(new WritableStream({
    async write(chunk) {
      if (chunk.type !== "data-question") return;
      seen.push(chunk.data);
      if (chunk.data.status === "pending" && chunk.id) await transport.answerQuestion(chunk.id, reply);
    },
  }));
  transport.close();
  return { seen, response: received.find((message) => message.id === 90) };
}

test("Codex's question request is a normalized question, and the answers go back as arrays under its own ids", async () => {
  const { seen, response } = await askedOnce(codexQuestionsAsked, { answers: { env: "Staging", note: "ship it" } });
  expect(seen[0]).toMatchObject({ status: "pending", questions: [
    { id: "env", header: "Environment", question: "Where should it deploy?", multiSelect: false, allowCustom: true, required: true,
      options: [{ label: "Staging", description: "The shared environment" }, { label: "Production" }] },
    { id: "note", options: [], allowCustom: true, secret: true },
  ] });
  expect(seen[1]).toMatchObject({ status: "answered", answers: { env: "Staging" } });
  expect(JSON.stringify(seen)).not.toContain("ship it");
  expect(response?.result).toEqual({ answers: { env: { answers: ["Staging"] }, note: { answers: ["ship it"] } } });
});

test("Codex is told the user skipped its questions", async () => {
  const { seen, response } = await askedOnce(codexQuestionsAsked, { cancelled: true });
  expect(seen[1]).toMatchObject({ status: "cancelled" });
  expect(response?.error?.message).toBe("The user skipped these questions.");
});

test("a question a spawned Codex agent asks after the turn ended reaches the host for its run, and the answer goes back to Codex", async () => {
  const at = { threadId: "th1", turnId: "tu1" };
  const spawn = { type: "collabAgentToolCall", id: "sp1", tool: "spawnAgent", senderThreadId: "th1", prompt: "Check the tests", model: "gpt-x", reasoningEffort: null, agentsStates: {} };
  let tell!: (message: Message) => void;
  const { sandbox, received } = fakeAppServer((message, send) => {
    tell = send;
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "item/completed", params: { ...at, item: { ...spawn, status: "completed", receiverThreadIds: ["th2"] } } });
      send({ method: "thread/started", params: { thread: { id: "th2", parentThreadId: "th1", agentNickname: "tester", agentRole: null } } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed", error: null } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const outside: HarnessV1StreamPart[] = [];
  session.observeUnprompted({ part: (part) => void outside.push(part), turn: () => undefined });
  await (await session.doPromptTurn({ prompt: "spawn", tools: [], skills: [], emit: () => {} })).done;
  const asked = () => outside.flatMap((part) => (part.type === "raw" && isQuestionEvent(part.rawValue) ? [part.rawValue] : []))[0];

  tell({ id: 91, method: "item/tool/requestUserInput", params: { threadId: "th2", turnId: "tu2", itemId: "q9", isBlocking: true, autoResolutionMs: null, questions: codexQuestionsAsked.slice(0, 1) } });
  while (!asked()) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(asked().parent).toBe("sp1");
  asked().reply({ answers: { env: "Production" } });
  while (!received.some((message) => message.id === 91)) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(received.find((message) => message.id === 91)?.result).toEqual({ answers: { env: { answers: ["Production"] } } });
  await session.doDestroy();
});

test("Codex registers the delegation tools as T3 Code's contract and starts the thread with the delegation instructions as developer instructions", async () => {
  const specs = await toolSpecs(delegationTools(stubDelegation(), "s"));
  const { sandbox, received } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: {} });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1" } } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      send({ method: "turn/completed", params: { threadId: "th1", turn: { id: "tu1", status: "completed" } } });
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const control = await session.doPromptTurn({ prompt: "Continue", tools: specs, skills: [], instructions: delegationInstructions("codex"), emit: () => {} });
  await control.done;
  const params = received.find((message) => message.method === "thread/start")?.params;
  expect(params.developerInstructions).toContain("## Koi delegation");
  expect(params.developerInstructions).toContain("`spawn_agent`");
  const contract = await contractSnapshot();
  expect(params.dynamicTools.map((spec: { name: string; description: string }) => [spec.name, spec.description])).toEqual(Object.entries(contract).map(([name, { description }]) => [name, description]));
  expect(params.dynamicTools.map((spec: { inputSchema: unknown }) => spec.inputSchema)).toEqual(Object.values(contract).map(({ inputSchema }) => inputSchema));
  await session.doStop();
});

test("Codex has no way to read a message now: an interrupted turn and the turn after it are each reported once, the late usage of the first never joining the second", async () => {
  let turns = 0;
  const { sandbox, received } = fakeAppServer((message, send) => {
    const threadId = "th1";
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: threadId, name: null }, model: "gpt-x" } });
    if (message.method === "turn/interrupt") {
      send({ id: message.id, result: {} });
      // Codex's news of the interrupted turn: its usage, then its end.
      send({ method: "thread/tokenUsage/updated", params: { threadId, turnId: "tu1", tokenUsage: { total: usage(7), last: usage(7) } } });
      send({ method: "turn/completed", params: { threadId, turn: { id: "tu1", status: "interrupted", error: null } } });
    }
    if (message.method !== "turn/start") return;
    const turnId = `tu${++turns}`;
    send({ id: message.id, result: { turn: { id: turnId } } });
    if (turns === 1) return send({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "m1", delta: "Working" } });
    send({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage: { total: usage(2), last: usage(2) } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed", error: null } } });
  });
  const session = await createCodex().doStart(start(sandbox));
  const first: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const interrupted = await session.doPromptTurn({ prompt: "one", tools: [], skills: [], abortSignal: stop.signal, emit: (part) => first.push(part) });
  while (!first.some((part) => part.type === "text-delta")) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(interrupted.deliverNow).toBeUndefined();
  stop.abort();
  await interrupted.done;
  const second: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn({ prompt: "two", tools: [], skills: [], emit: (part) => second.push(part) })).done;
  expect(received.filter((message) => message.method === "turn/interrupt")).toHaveLength(1);
  expect(first.filter((part) => part.type === "finish")).toHaveLength(1);
  expect(first.at(-1)).toMatchObject({ finishReason: { unified: "interrupted" } });
  expect(second.filter((part) => part.type === "finish")).toHaveLength(1);
  const total = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => (part.type === "finish" ? [part.totalUsage.inputTokens.total] : []));
  // TODO: the interrupted turn's own usage (7) is dropped with the rest of what Codex sends of it, as for every Stop.
  expect(total(first)).toEqual([undefined]);
  expect(total(second)).toEqual([4]);
  await session.doDestroy();
});
