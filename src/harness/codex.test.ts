import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import { expect, test } from "nsh/test";
import { createCodex } from "./codex";

type Message = { id?: number; method?: string; params?: any; result?: any };

/** A sandbox whose `codex app-server` is `serve`: it gets each JSON-RPC message and sends with `send`. */
function fakeAppServer(serve: (message: Message, send: (message: Message) => void) => void) {
  const encoder = new TextEncoder();
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const send = (message: Message) => output.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
  const received: Message[] = [];
  const decoder = new TextDecoder();
  let buffer = "";
  const spawn = async () => ({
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
  });
  return { sandbox: { spawn } as unknown as SandboxSession, received };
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
  const control = await session.doPromptTurn({ prompt: "list files", tools: [], skills: [], emit: (part) => parts.push(part) });
  while (!parts.some((part) => part.type === "tool-approval-request")) await new Promise((resolve) => setTimeout(resolve, 1));
  await control.submitToolApproval({ approvalId: "100", approved: true, session: true });
  await control.done;

  expect(titles).toEqual(["Fix login"]);
  expect(received.find((message) => message.method === "turn/start")?.params.input).toEqual([{ type: "text", text: "list files", text_elements: [] }]);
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
    totalUsage: { inputTokens: { total: 6, noCache: 3, cacheRead: 3, cacheWrite: 0 }, outputTokens: { total: 3, text: 3, reasoning: 0 } },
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
  expect(received.find((message) => message.method === "thread/resume")?.params.threadId).toBe("th9");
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
