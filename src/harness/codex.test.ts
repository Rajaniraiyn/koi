import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { SandboxSession } from "./sandbox";
import { expect, test } from "nsh/test";
import { createCodex } from "./codex";
import { toolResult } from "./codex-items";
import { codexExited } from "./codex-server";

type Message = { id?: number; method?: string; params?: any; result?: any; error?: { message: string } };

/**
 * A sandbox whose `codex app-server` is `serve`: it gets each JSON-RPC message and sends with `send`. `exit` ends the
 * running server, as one that crashed or was killed; the next spawn is a new one (`spawned` counts them).
 */
function fakeAppServer(serve: (message: Message, send: (message: Message) => void) => void) {
  const encoder = new TextEncoder();
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const send = (message: Message) => output.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
  const received: Message[] = [];
  const decoder = new TextDecoder();
  let buffer = "";
  let spawned = 0;
  const spawn = async () => {
    spawned++;
    return {
      stdout: new ReadableStream<Uint8Array>({ start: (controller) => void (output = controller) }),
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
    get spawned() {
      return spawned;
    },
    exit: () => output.close(),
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
    harnessMetadata: { codex: { threadId: "th1", turnId: "tu1" } },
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

test("Codex lists every page of its models, without the hidden ones", async () => {
  const pages: Record<string, { data: object[]; nextCursor: string | null }> = {
    first: { data: [{ model: "a", displayName: "A", description: "", hidden: false, isDefault: true }], nextCursor: "2" },
    "2": { data: [{ model: "b", displayName: "B", description: "", hidden: true, isDefault: false }, { model: "c", displayName: "C", description: "", hidden: false, isDefault: false }], nextCursor: null },
  };
  const { sandbox } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "model/list") send({ id: message.id, result: pages[message.params.cursor ?? "first"] });
  });
  expect((await createCodex().models(sandbox)).map((model) => model.id)).toEqual(["a", "c"]);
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
