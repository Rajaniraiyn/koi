import { z } from "zod";
import { expect, test } from "nsh/test";
import type { HarnessV1StreamPart, HarnessV1ToolSpec } from "@ai-sdk/harness";
import type { SandboxSession } from "./sandbox";
import { createHost } from "../host";
import { localSystem } from "../host/system";
import { echoHarnesses, until as waitFor } from "../sync/testing";
import { contractSnapshot, stubDelegation } from "../host/delegate/testing";
import { delegationInstructions, delegationTools } from "../host/delegate/tools";
import { type HostToolSpec, toolSpecs } from "../host/tools";
import { allowForSession, claudePromptCache, createClaudeCode } from "./claude-code";
import { toolResult } from "./claude-content";
import { isQuestionEvent, isSubagentEvent } from "./define";
import { subagentSteps } from "./claude-subagents";
import { createNshSandbox, splitCommand } from "./sandbox";

test("allowing for the session keeps Claude's suggestions to the session, or adds a rule for the tool", () => {
  expect(allowForSession("Bash", [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls:*" }], behavior: "allow", destination: "localSettings" }])).toEqual([
    { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls:*" }], behavior: "allow", destination: "session" },
  ]);
  expect(allowForSession("Write", undefined)).toEqual([{ type: "addRules", rules: [{ toolName: "Write" }], behavior: "allow", destination: "session" }]);
});

const block = (content: string, isError = false) => ({ type: "tool_result" as const, tool_use_id: "t", content, is_error: isError });

test("a Bash command that exits non-zero ran: its output and exit code, no error", () => {
  expect(toolResult("Bash", block("Exit code 2\n# tsllvm\n\nerror", true), "Error: Exit code 2\n# tsllvm\n\nerror")).toEqual({
    result: { stdout: "# tsllvm\n\nerror", stderr: "", interrupted: false, exitCode: 2 },
    isError: false,
  });
  expect(toolResult("Bash", block("Error: Exit code 1", true), undefined)).toEqual({ result: { stdout: "", stderr: "", interrupted: false, exitCode: 1 }, isError: false });
});

test("another tool's error is its message alone; a result is the CLI's structured one, else its text", () => {
  expect(toolResult("Edit", block("<tool_use_error>String to replace not found in file.</tool_use_error>", true), undefined)).toEqual({ result: "String to replace not found in file.", isError: true });
  expect(toolResult("Bash", block("The user doesn't want to proceed with this tool use.", true), undefined)).toEqual({ result: "The user doesn't want to proceed with this tool use.", isError: true });
  expect(toolResult("Glob", block("a.md"), { filenames: ["a.md"] })).toEqual({ result: { filenames: ["a.md"] }, isError: false });
  expect(toolResult("mcp__docs__lookup", block("text"), undefined)).toEqual({ result: "text", isError: false });
});

test("a subagent's messages are steps under its Agent call, and its task's news its run's", () => {
  const parts: HarnessV1StreamPart[] = [];
  const steps = subagentSteps((part) => parts.push(part), new Map());
  steps.started("a1", "Agent", { description: "Look", subagent_type: "Explore", prompt: "Look around" });
  // A task of another kind (a background shell) is no subagent's.
  steps.task({ subtype: "task_started", task_id: "sh", tool_use_id: "bash1", description: "npm run dev" });
  steps.task({ subtype: "task_started", task_id: "k1", tool_use_id: "a1", description: "Look", is_backgrounded: false });
  steps.said("a1", "u1", [{ type: "text", text: "Hi" }, { type: "tool_use", id: "r1", name: "Read", input: { file_path: "/a" } }]);
  // A call that asks first is sent once.
  steps.asking("Bash", { command: "ls" }, "b1", "k1");
  steps.said("a1", "u2", [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "ls" } }]);
  steps.answered("a1", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "r1", content: "text" }] } });
  steps.task({ subtype: "task_notification", task_id: "k1", status: "failed", summary: "", output_file: "" });
  const nestedIn = (part: HarnessV1StreamPart) => ("providerMetadata" in part ? part.providerMetadata : "harnessMetadata" in part ? part.harnessMetadata : undefined)?.koi?.parentToolCallId;
  expect(parts.filter((part) => part.type !== "raw").map((part) => [part.type, nestedIn(part)])).toEqual([
    ["text-start", "a1"], ["text-delta", "a1"], ["text-end", "a1"], ["tool-call", "a1"], ["tool-call", "a1"], ["tool-result", "a1"],
  ]);
  const runs = parts.flatMap((part) => (part.type === "raw" ? [part.rawValue] : []));
  expect(runs).toEqual([
    { type: "koi-subagent", toolCallId: "a1", status: "running", description: "Look", agentType: "Explore", prompt: "Look around", model: undefined },
    { type: "koi-subagent", toolCallId: "a1", description: "Look", agentType: undefined, prompt: undefined, background: false },
    { type: "koi-subagent", toolCallId: "a1", status: "failed", result: undefined, usage: undefined },
  ]);
});

/** A line the Agent SDK writes to the CLI: a control request, or a user message (a prompt or a steer). */
type Frame = { type: string; request_id?: string; request?: { subtype: string }; response?: { request_id?: string; response?: unknown }; uuid?: string; message?: { content: unknown } };
/** One `claude` process the fake ran: its command, what it was sent, whether it was killed. */
type Run = { command: string; frames: Frame[]; killed: boolean; send: (message: object) => void; exit: (code: number, stderr?: string) => void };

/**
 * A sandbox whose every `claude` is a fake CLI: it answers the SDK's control requests, and hands each user message to
 * `serve` with its run, to answer as the CLI would.
 */
function fakeClaude(serve: (frame: Frame, run: Run) => void, backgrounded = true) {
  const encoder = new TextEncoder();
  const runs: Run[] = [];
  const spawn = async ({ command }: { command: string }) => {
    let output: ReadableStreamDefaultController<Uint8Array> | undefined;
    let errors: ReadableStreamDefaultController<Uint8Array> | undefined;
    let exited = (_code: number) => {};
    const waited = new Promise<{ exitCode: number }>((resolve) => (exited = (exitCode) => resolve({ exitCode })));
    const run: Run = {
      command,
      frames: [],
      killed: false,
      send: (message) => output?.enqueue(encoder.encode(`${JSON.stringify(message)}\n`)),
      exit(code, stderr) {
        if (stderr) errors?.enqueue(encoder.encode(stderr));
        output?.close();
        errors?.close();
        exited(code);
      },
    };
    runs.push(run);
    const decoder = new TextDecoder();
    let buffer = "";
    return {
      stdout: new ReadableStream<Uint8Array>({ start: (controller) => void (output = controller) }),
      stderr: new ReadableStream<Uint8Array>({ start: (controller) => void (errors = controller) }),
      stdin: new WritableStream<Uint8Array>({
        write(bytes) {
          const lines = (buffer + decoder.decode(bytes)).split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines.filter(Boolean)) {
            const frame: Frame = JSON.parse(line);
            run.frames.push(frame);
            if (frame.type === "control_request") run.send({ type: "control_response", response: { subtype: "success", request_id: frame.request_id, response: frame.request?.subtype === "interrupt" ? { still_queued: [] } : frame.request?.subtype === "background_tasks" ? { backgrounded } : {} } });
            else serve(frame, run);
          }
        },
      }),
      wait: () => waited,
      kill: async () => {
        run.killed = true;
        run.exit(143);
      },
    };
  };
  const sandbox: SandboxSession = { ...createNshSandbox({ workDir: "/" }), spawn };
  return { sandbox, runs };
}

const init = { type: "system", subtype: "init", session_id: "c1", model: "opus", uuid: "i1" };
/** The CLI starting a reply that says `words`. */
const saying = (id: string, words: string) => [
  { type: "stream_event", uuid: `${id}e1`, session_id: "c1", parent_tool_use_id: null, event: { type: "message_start", message: { id } } },
  { type: "stream_event", uuid: `${id}e2`, session_id: "c1", parent_tool_use_id: null, event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
  { type: "stream_event", uuid: `${id}e3`, session_id: "c1", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: words } } },
];
const result = (uuid: string) => ({
  type: "result", subtype: "success", uuid, session_id: "c1", is_error: false, result: "", duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0,
  usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, modelUsage: {}, permission_denials: [],
});
const prompted = (run: Run) => run.frames.filter((frame) => frame.type === "user").map((frame) => frame.message?.content);
const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((resolve) => setTimeout(resolve, 1));
};
const start = (sandbox: SandboxSession) => ({ sessionId: "s", sandboxSession: sandbox, sessionWorkDir: "/w" });
const turnOf = (prompt: string, parts: HarnessV1StreamPart[], abortSignal?: AbortSignal) => ({ prompt, tools: [], skills: [], abortSignal, emit: (part: HarnessV1StreamPart) => void parts.push(part) });
const words = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => (part.type === "text-delta" ? [part.delta] : [])).join("");

test("Claude reopens a session with changed feature settings and keeps its configured endpoint", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => {
    run.send(init);
    run.send(result("r1"));
  });
  const session = await createClaudeCode({ settings: { env: { EXAMPLE: "preserved" } } }).doStart(start(sandbox));
  const settingsOf = (run: Run) => {
    const argv = splitCommand(run.command);
    return JSON.parse(argv[argv.indexOf("--settings") + 1]);
  };
  try {
    const options = { apiBaseURL: "https://gateway.example.test/anthropic" };
    const env = { EXAMPLE: "preserved", ANTHROPIC_BASE_URL: options.apiBaseURL };
    await (await session.doPromptTurn({ ...turnOf("Continue", []), options })).done;
    expect(settingsOf(runs[0])).toMatchObject({ disableClaudeAiConnectors: true, disableArtifact: true, enableArtifact: false, env });

    await (await session.doPromptTurn({ ...turnOf("Enable features", []), options: { ...options, appConnectors: true, artifacts: true } })).done;
    expect(runs[0].killed).toBe(true);
    expect(runs[1].command).toContain("--resume c1");
    expect(settingsOf(runs[1])).toEqual({ env });
  } finally {
    await session.doStop();
  }
});

test("Claude's synthetic OAuth error fails the turn even when its result says success, and retry reopens the CLI", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => {
    run.send(init);
    if (runs.length === 1) {
      run.send({
        type: "assistant", uuid: "auth-error", session_id: "c1", parent_tool_use_id: null, error: "authentication_failed",
        message: { model: "<synthetic>", content: [{ type: "text", text: "Failed to authenticate: OAuth session expired and could not be refreshed" }] },
      });
      run.send(result("false-success"));
      return;
    }
    [...saying("m2", "Continued"), result("r2")].forEach(run.send);
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  try {
    const first: HarnessV1StreamPart[] = [];
    await (await session.doPromptTurn({ ...turnOf("Prior conversation and next prompt", first), model: "haiku" })).done;
    expect(first.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "error" } });
    const error = first.find((part) => part.type === "error");
    expect(String(error?.type === "error" && error.error)).toContain("Sign in to Claude Code on this machine, then retry.");

    const retry: HarnessV1StreamPart[] = [];
    await (await session.doPromptTurn({ ...turnOf("Prior conversation and next prompt", retry), model: "haiku" })).done;
    expect(runs.length).toBe(2);
    expect(runs[1].command).toContain("--resume c1");
    expect(words(retry)).toBe("Continued");
  } finally {
    await session.doDestroy();
  }
});

test("Claude surfaces a result marked as an error even without an assistant error frame", async () => {
  const { sandbox } = fakeClaude((_frame, run) => run.send({ ...result("rejected"), is_error: true, result: "Model unavailable" }));
  const session = await createClaudeCode().doStart(start(sandbox));
  try {
    const parts: HarnessV1StreamPart[] = [];
    await (await session.doPromptTurn(turnOf("hello", parts))).done;
    expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "error" } });
    const error = parts.find((part) => part.type === "error");
    expect(String(error?.type === "error" && error.error)).toContain("Model unavailable");
  } finally {
    await session.doDestroy();
  }
});

test("Claude reports turn deltas from cumulative usage and retains its accounting baseline when resumed", async () => {
  let turns = 0;
  const { sandbox } = fakeClaude((_frame, run) => {
    turns++;
    run.send(init);
    run.send({ ...result(`r${turns}`), total_cost_usd: turns * 0.125,
      usage: { input_tokens: 10 * turns, output_tokens: 2 * turns, cache_read_input_tokens: 100 * turns, cache_creation_input_tokens: 0 } });
  });
  const harness = createClaudeCode();
  const session = await harness.doStart(start(sandbox));
  async function ask(native: typeof session, expectedTotal: number) {
    const parts: HarnessV1StreamPart[] = [];
    await (await native.doPromptTurn(turnOf("request", parts))).done;
    expect(parts.at(-1)).toMatchObject({
      type: "finish",
      totalUsage: { inputTokens: { total: 110, noCache: 10, cacheRead: 100 }, outputTokens: { total: 2 } },
      harnessMetadata: { "claude-code": { costUsd: 0.125, sessionCostUsd: expectedTotal } },
    });
  }
  try {
    await ask(session, 0.125);
    await ask(session, 0.25);
    const resumed = await harness.doStart({ ...start(sandbox), resumeFrom: session.resumeState?.() });
    try {
      await ask(resumed, 0.375);
    } finally {
      await resumed.doDestroy();
    }
  } finally {
    await session.doDestroy();
  }
});

test("an auth rejection overrides a previously healthy CLI status until it is checked again", async () => {
  const { sandbox } = fakeClaude((_frame, run) => {
    run.send(init);
    run.send({ type: "assistant", session_id: "c1", parent_tool_use_id: null, error: "authentication_failed",
      message: { content: [{ type: "text", text: "OAuth session expired" }] } });
  });
  const harness = { ...createClaudeCode(), health: async () => ({ installed: true, signedIn: true, message: "Ready" }) };
  const host = createHost("claude-auth-rejection", "desk", { "claude-code": { harness } }, { ...localSystem(), sandbox });
  const id = await host.createSession("/w");
  try {
    expect((await host.health(false, true, "claude-code"))["claude-code"]?.signedIn).toBe(true);
    await host.send(id, "hello");
    await waitFor(() => host.chat(id).status === "error");
    expect((await host.health(false, true, "claude-code"))["claude-code"]).toMatchObject({ installed: true, signedIn: false });
    expect((await host.health(true, true, "claude-code"))["claude-code"]?.signedIn).toBe(true);
  } finally {
    await host.removeSession(id);
  }
});

test("switching an existing chat to Claude shows the rejection and retry hands off the same conversation", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => {
    run.send(init);
    if (runs.length === 1) run.send({ ...result("rejected"), is_error: true, result: "Claude rejected the request" });
    else [...saying("m2", "Continued"), result("r2")].forEach(run.send);
  });
  const host = createHost("claude-switch-error", "desk", { ...echoHarnesses, "claude-code": { harness: createClaudeCode() } }, { ...localSystem(), sandbox });
  const id = await host.createSession("/w");
  try {
    await host.setAgent(id, "codex");
    await host.send(id, "/exit");
    const chat = host.chat(id);
    await waitFor(() => chat.status === "ready" && chat.messages.length === 2);
    const selection = host.sessions()[0];
    await host.selectModel(id, { agent: "claude-code", model: "haiku", confirmed: { agent: selection.agent, model: selection.model ?? null } });
    await host.send(id, "What was my first message?");
    await waitFor(() => chat.status === "error");
    expect(chat.error?.message).toBe("Claude rejected the request");

    await host.regenerate(id);
    await waitFor(() => chat.status === "ready" && chat.messages.length === 4);
    expect(runs.length).toBe(2);
    for (const run of runs) {
      expect(String(prompted(run)[0])).toContain("Prior user message\n\n/exit");
      expect(String(prompted(run)[0])).toContain("New user message\n\nWhat was my first message?");
      expect(run.command).toContain("--model haiku");
    }
  } finally {
    await host.removeSession(id);
  }
});

test("a stopped Claude turn is interrupted, and what the CLI still says of it is dropped", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    const [first] = prompted(run);
    if (frame.message?.content === first) return [init, ...saying("m1", "Hi")].forEach(run.send);
    // The stopped turn's late words and result, then the next turn's reply.
    [...saying("m1", " late"), result("r1"), ...saying("m2", "Two"), result("r2")].forEach(run.send);
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const first: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const stopped = await session.doPromptTurn(turnOf("one", first, stop.signal));
  await until(() => first.some((part) => part.type === "text-delta"));
  stop.abort();
  await stopped.done;
  expect(first.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "interrupted" } });
  await until(() => runs[0].frames.some((frame) => frame.request?.subtype === "interrupt"));

  const second: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn(turnOf("two", second))).done;
  expect([words(first), words(second)]).toEqual(["Hi", "Two"]);
  expect(second.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(runs.length).toBe(1);
  await session.doDestroy();
});

test("a Claude turn stopped with a steer the CLI has not read ends the CLI: the steer is refused, never its own turn", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    // Each run's first prompt is answered; a steer is never read.
    if (frame.uuid) return;
    if (runs.length === 1) return [init, ...saying("m1", "Hi")].forEach(run.send);
    [init, ...saying("m2", "Two"), result("r2")].forEach(run.send);
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const first: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const stopped = await session.doPromptTurn(turnOf("one", first, stop.signal));
  await until(() => first.some((part) => part.type === "text-delta"));
  const steer = Promise.resolve(stopped.submitUserMessage?.("and more")).then(() => "taken", () => "refused");
  await until(() => prompted(runs[0]).includes("and more"));
  stop.abort();
  await stopped.done;
  expect(await steer).toBe("refused");
  expect(first.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "interrupted" } });
  expect(runs[0].killed).toBe(true);
  expect(runs[0].frames.some((frame) => frame.request?.subtype === "interrupt")).toBe(false);
  // A steer after the stop is refused at once.
  expect(await Promise.resolve(stopped.submitUserMessage?.("late")).then(() => "taken", () => "refused")).toBe("refused");

  // The next turn starts another CLI, which resumes the conversation.
  const second: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn(turnOf("two", second))).done;
  expect(runs.length).toBe(2);
  expect(runs[1].command).toContain("--resume c1");
  expect(prompted(runs[1])).toEqual(["two"]);
  expect(words(second)).toBe("Two");
  await session.doDestroy();
});

test("a CLI that exits mid-turn fails the turn with why, refuses its steers, and the next turn starts another", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    if (frame.uuid) return run.exit(1, "claude: out of memory");
    if (runs.length === 1) return [init, ...saying("m1", "Hi")].forEach(run.send);
    [init, ...saying("m2", "Two"), result("r2")].forEach(run.send);
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const first: HarnessV1StreamPart[] = [];
  const failing = await session.doPromptTurn(turnOf("one", first));
  await until(() => first.some((part) => part.type === "text-delta"));
  const steer = Promise.resolve(failing.submitUserMessage?.("and more")).then(() => "taken", () => "refused");
  await failing.done;
  expect(await steer).toBe("refused");
  expect(first.slice(-3).map((part) => part.type)).toEqual(["error", "finish-step", "finish"]);
  expect(first.at(-1)).toMatchObject({ finishReason: { unified: "error" } });
  const error = first.find((part) => part.type === "error");
  expect(String(error?.type === "error" && error.error)).toContain("out of memory");

  const second: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn(turnOf("two", second))).done;
  expect(runs.length).toBe(2);
  expect(runs[1].command).toContain("--resume c1");
  expect(words(second)).toBe("Two");
  await session.doDestroy();
});

const launched = (uuid: string) => [
  { type: "assistant", uuid: `${uuid}a`, session_id: "c1", parent_tool_use_id: null, message: { id: `${uuid}m`, role: "assistant", content: [{ type: "tool_use", id: "a1", name: "Agent", input: { description: "Look", subagent_type: "Explore", prompt: "Look around", run_in_background: true } }] } },
  { type: "system", subtype: "task_started", uuid: `${uuid}t`, session_id: "c1", task_id: "k1", tool_use_id: "a1", description: "Look", is_backgrounded: true },
  { type: "user", uuid: `${uuid}u`, session_id: "c1", parent_tool_use_id: null, tool_use_result: { status: "async_launched", agentId: "k1" },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "a1", content: "launched" }] } },
  result(`${uuid}r`),
];
const runOf = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => (part.type === "raw" && isSubagentEvent(part.rawValue) ? [part.rawValue] : []));

test("a background agent's news after its turn goes out of turn, and the CLI's own reply is a turn the host opens", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => [init, ...saying("m1", "Launching"), ...launched("x")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const outside: HarnessV1StreamPart[] = [];
  const own: HarnessV1StreamPart[] = [];
  const ownSignal = new AbortController();
  let driven = false;
  session.observeUnprompted({
    part: (part) => void outside.push(part),
    turn: () => ({ emit: (part) => void own.push(part), abortSignal: ownSignal.signal, drive: () => void (driven = true) }),
  });
  const first: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn(turnOf("go", first))).done;
  expect(first.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  // Its run was left going: running, in the background.
  expect(runOf(first).at(-1)).toMatchObject({ toolCallId: "a1", background: true });
  expect(outside).toEqual([]);

  // After the turn: the task's news, a step of the subagent, its end.
  runs[0].send({ type: "system", subtype: "task_progress", uuid: "p1", session_id: "c1", task_id: "k1", tool_use_id: "a1", description: "Look", usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 }, summary: "Reading" });
  runs[0].send({ type: "assistant", uuid: "s1", session_id: "c1", parent_tool_use_id: "a1", message: { id: "sm", role: "assistant", content: [{ type: "text", text: "Found it" }] } });
  runs[0].send({ type: "system", subtype: "task_notification", uuid: "n1", session_id: "c1", task_id: "k1", tool_use_id: "a1", status: "completed", summary: "Done looking", output_file: "" });
  await until(() => runOf(outside).some((run) => run.status === "done"));
  expect(runOf(outside).map(({ toolCallId, summary, status }) => [toolCallId, summary, status])).toEqual([["a1", "Reading", undefined], ["a1", undefined, "done"]]);
  expect(outside.some((part) => part.type === "text-delta" && part.delta === "Found it")).toBe(true);

  // The CLI's reply to it, with no prompt: a turn of its own, with its usage.
  [...saying("m2", "It found it"), result("r2")].forEach(runs[0].send);
  await until(() => own.some((part) => part.type === "finish"));
  expect(driven).toBe(true);
  expect(own[0]).toMatchObject({ type: "stream-start" });
  expect(words(own)).toBe("It found it");
  expect(own.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(runs.length).toBe(1);
  await session.doDestroy();
});

test("when no host takes the CLI's own reply it is dropped, and the CLI exiting stops a background run still going", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => [init, ...launched("x")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const outside: HarnessV1StreamPart[] = [];
  session.observeUnprompted({ part: (part) => void outside.push(part), turn: () => undefined });
  await (await session.doPromptTurn(turnOf("go", []))).done;
  [...saying("m2", "unseen"), result("r2")].forEach(runs[0].send);
  runs[0].exit(1, "claude: killed");
  await until(() => runOf(outside).some((run) => run.status === "stopped"));
  expect(runOf(outside)).toEqual([{ type: "koi-subagent", toolCallId: "a1", status: "stopped", error: "Claude Code exited" }]);
  await session.doDestroy();
});

const askInput = {
  questions: [
    { question: "Which database?", header: "Database", multiSelect: false, options: [{ label: "SQLite", description: "Embedded" }, { label: "Postgres", description: "Server", preview: "pg" }] },
    { question: "Which extras?", header: "Extras", multiSelect: true, options: [{ label: "Auth", description: "Sign in" }, { label: "Billing", description: "Pay" }] },
  ],
};
/** The CLI asking for `AskUserQuestion` (by a subagent, with `agent_id`) once it has the first prompt. */
const askRequest = (agent?: string) => ({
  type: "control_request", request_id: "ask1",
  request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: askInput, tool_use_id: "tu1", ...(agent ? { agent_id: agent } : {}) },
});
const permissionReplyTo = (run: Run, id: string) => run.frames.find((frame) => frame.type === "control_response" && frame.response?.request_id === id)?.response?.response;
const permissionReply = (run: Run) => permissionReplyTo(run, "ask1");
const questionIn = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => (part.type === "raw" && isQuestionEvent(part.rawValue) ? [part.rawValue] : []))[0];

test("Claude's AskUserQuestion is a normalized question, and the answers go back as the tool's updated input", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, askRequest()].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn(turnOf("go", parts));
  await until(() => questionIn(parts) !== undefined);
  const asked = questionIn(parts);
  expect(asked.parent).toBeUndefined();
  expect(asked.questions).toEqual([
    { id: "q0", header: "Database", question: "Which database?", multiSelect: false, allowCustom: true, required: true,
      options: [{ label: "SQLite", description: "Embedded" }, { label: "Postgres", description: "Server", preview: "pg" }] },
    { id: "q1", header: "Extras", question: "Which extras?", multiSelect: true, allowCustom: true, required: true,
      options: [{ label: "Auth", description: "Sign in" }, { label: "Billing", description: "Pay" }] },
  ]);
  asked.reply({ answers: { q0: "SQLite", q1: ["Auth", "Billing"] } });
  await until(() => permissionReply(runs[0]) !== undefined);
  expect(permissionReply(runs[0])).toMatchObject({ behavior: "allow", updatedInput: { questions: askInput.questions, answers: { "Which database?": "SQLite", "Which extras?": "Auth, Billing" } } });
  runs[0].send(result("r1"));
  await control.done;
  await session.doDestroy();
});

test("Claude's question the user skips, or the turn's stop ends, is denied with why", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, askRequest()].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const control = await session.doPromptTurn(turnOf("go", parts, stop.signal));
  await until(() => questionIn(parts) !== undefined);
  stop.abort();
  await control.done;
  await until(() => permissionReply(runs[0]) !== undefined);
  expect(permissionReply(runs[0])).toMatchObject({ behavior: "deny", message: "The user skipped the question." });
  // Whoever answers it afterwards changes nothing: the agent's wait is over.
  questionIn(parts).reply({ answers: { q0: "SQLite", q1: [] } });
  await session.doDestroy();
});

test("a background subagent's question reaches the host for its run, with no turn open, and the CLI exiting cancels it", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => [init, ...launched("x")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const outside: HarnessV1StreamPart[] = [];
  session.observeUnprompted({ part: (part) => void outside.push(part), turn: () => undefined });
  await (await session.doPromptTurn(turnOf("go", []))).done;

  runs[0].send(askRequest("k1"));
  await until(() => questionIn(outside) !== undefined);
  const asked = questionIn(outside);
  expect(asked.parent).toBe("a1");
  asked.reply({ answers: { q0: "Postgres", q1: [] } });
  await until(() => permissionReply(runs[0]) !== undefined);
  expect(permissionReply(runs[0])).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Which database?": "Postgres", "Which extras?": "" } } });

  // A second question is still waiting when the CLI exits: it is cancelled, not left hanging.
  runs[0].send({ ...askRequest("k1"), request_id: "ask2" });
  await until(() => outside.filter((part) => part.type === "raw" && isQuestionEvent(part.rawValue)).length === 2);
  const second = outside.flatMap((part) => (part.type === "raw" && isQuestionEvent(part.rawValue) ? [part.rawValue] : []))[1];
  runs[0].exit(1, "claude: killed");
  expect(await second.settled).toEqual({ cancelled: true });
  await session.doDestroy();
});

test("a subagent's question with no turn open and no run known is refused, not left waiting", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, ...saying("m1", "Hi"), result("r1")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  session.observeUnprompted({ part: () => {}, turn: () => undefined });
  await (await session.doPromptTurn(turnOf("go", []))).done;
  runs[0].send(askRequest("unknown"));
  await until(() => permissionReply(runs[0]) !== undefined);
  expect(permissionReply(runs[0])).toMatchObject({ behavior: "deny" });
  expect(JSON.stringify(permissionReply(runs[0]))).toContain("No conversation turn is open");
  await session.doDestroy();
});

const lookup = { name: "lookup", description: "Looks something up.", inputSchema: { type: "object" as const, properties: { query: { type: "string" as const, description: "What to look up" } }, required: ["query"] } };
/** The CLI calling `method` of the SDK's in-process server `koi`, as request `id`. */
const mcpRequest = (id: string, method: string, params: object = {}) =>
  ({ type: "control_request", request_id: id, request: { subtype: "mcp_message", server_name: "koi", message: { jsonrpc: "2.0", id, method, params } } });
const mcpReply = (run: Run, id: string) => run.frames.find((frame) => frame.type === "control_response" && frame.response?.request_id === id)?.response?.response;
const callLookup = (id: string) => mcpRequest(id, "tools/call", { name: "lookup", arguments: { query: "koi" } });
const hostCalls = (parts: HarnessV1StreamPart[]) => parts.filter((part) => part.type === "tool-call" || part.type.startsWith("tool-input") || part.type === "tool-result");

test("Claude's CLI is served the host's tools by an in-process server, with their schemas", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, mcpRequest("list", "tools/list")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const control = await session.doPromptTurn({ ...turnOf("go", []), tools: [lookup, { name: "loose", inputSchema: { type: "array" } }] });
  await until(() => mcpReply(runs[0], "list") !== undefined);
  expect(runs[0].frames.find((frame) => frame.request?.subtype === "initialize")).toMatchObject({ request: { sdkMcpServers: ["koi"] } });
  expect(mcpReply(runs[0], "list")).toMatchObject({ mcp_response: { result: { tools: [{
    name: "lookup", description: "Looks something up.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What to look up" } }, required: ["query"] },
  }] } } });
  runs[0].send(result("r1"));
  await control.done;
  await session.doDestroy();
});

test("a host tool's call is the host's, shown once: its result goes back to the CLI, with no approval asked", async () => {
  const native = { type: "tool_use", id: "n1", name: "mcp__koi__lookup", input: { query: "koi" } };
  const { sandbox, runs } = fakeClaude((frame, run) => {
    if (frame.type === "user" && !frame.uuid) {
      return [
        init,
        { type: "stream_event", uuid: "e1", session_id: "c1", parent_tool_use_id: null, event: { type: "message_start", message: { id: "m1" } } },
        { type: "stream_event", uuid: "e2", session_id: "c1", parent_tool_use_id: null, event: { type: "content_block_start", index: 0, content_block: { ...native, input: {} } } },
        { type: "stream_event", uuid: "e3", session_id: "c1", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"query\":\"koi\"}" } } },
        { type: "stream_event", uuid: "e4", session_id: "c1", parent_tool_use_id: null, event: { type: "content_block_stop", index: 0 } },
        { type: "assistant", uuid: "a1", session_id: "c1", parent_tool_use_id: null, message: { id: "m1", role: "assistant", content: [native] } },
        { type: "control_request", request_id: "perm", request: { subtype: "can_use_tool", tool_name: "mcp__koi__lookup", input: native.input, tool_use_id: "n1" } },
        callLookup("call"),
      ].forEach(run.send);
    }
    if (frame.type === "control_response" && frame.response?.request_id === "call") {
      [{ type: "user", uuid: "u1", session_id: "c1", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "n1", content: "Found koi" }] } },
        ...saying("m2", "Done"), result("r1")].forEach(run.send);
    }
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ ...turnOf("go", parts), tools: [lookup] });
  await until(() => parts.some((part) => part.type === "tool-call"));
  const call = parts.find((part) => part.type === "tool-call");
  expect(call).toMatchObject({ toolName: "lookup", input: JSON.stringify({ query: "koi" }), providerExecuted: false, dynamic: true });
  expect(parts[0]).toMatchObject({ type: "stream-start", warnings: [] });
  if (call?.type !== "tool-call") throw new Error("no call");
  const { toolCallId } = call;
  await control.submitToolResult({ toolCallId, output: { hits: 1 }, isError: false, toolResult: { type: "tool-result", toolCallId, toolName: "lookup", output: { type: "text", value: "Found koi" } } });
  await control.done;
  expect(mcpReply(runs[0], "call")).toMatchObject({ mcp_response: { result: { content: [{ type: "text", text: "Found koi" }], isError: false } } });
  expect(permissionReplyTo(runs[0], "perm")).toMatchObject({ behavior: "allow", updatedInput: { query: "koi" } });
  // The CLI's own parts for the call are left out: the host's call is its one.
  expect(hostCalls(parts)).toEqual([call]);
  expect(parts.some((part) => part.type === "tool-approval-request")).toBe(false);
  expect(words(parts)).toBe("Done");
  await session.doDestroy();
});

test("a host tool called with no turn open, or whose turn ends first, gets an error result, never a wait", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    if (frame.type === "user" && runs[0].frames.filter((sent) => sent.type === "user").length === 1) [init, callLookup("early"), result("r1")].forEach(run.send);
    else if (frame.type === "user") run.send(callLookup("stopped"));
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const first: HarnessV1StreamPart[] = [];
  await (await session.doPromptTurn({ ...turnOf("one", first), tools: [lookup] })).done;
  // Its result came before the host could answer: the call is the turn's, which ended.
  await until(() => mcpReply(runs[0], "early") !== undefined);
  runs[0].send(callLookup("late"));
  await until(() => mcpReply(runs[0], "late") !== undefined);
  for (const id of ["early", "late"]) expect(mcpReply(runs[0], id)).toMatchObject({ mcp_response: { result: { content: [{ type: "text", text: "The turn ended." }], isError: true } } });

  const second: HarnessV1StreamPart[] = [];
  const stop = new AbortController();
  const stopped = await session.doPromptTurn({ ...turnOf("two", second, stop.signal), tools: [lookup] });
  await until(() => second.some((part) => part.type === "tool-call"));
  stop.abort();
  await until(() => mcpReply(runs[0], "stopped") !== undefined);
  expect(mcpReply(runs[0], "stopped")).toMatchObject({ mcp_response: { result: { content: [{ type: "text", text: "The turn ended." }], isError: true } } });
  // A result after the stop changes nothing.
  const call = second.find((part) => part.type === "tool-call");
  if (call?.type !== "tool-call") throw new Error("no call");
  await stopped.submitToolResult({ toolCallId: call.toolCallId, output: "late", isError: false });
  await session.doDestroy();
});

test("Claude reopens its CLI when the host's tools change, and keeps it while they stay", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, result("r")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const turn = async (tools: HarnessV1ToolSpec[]) => void await (await session.doPromptTurn({ ...turnOf("go", []), tools })).done;
  await turn([lookup]);
  await turn([lookup]);
  expect(runs.length).toBe(1);
  await turn([{ ...lookup, description: "Looks it up." }]);
  await turn([]);
  expect(runs.map((run) => run.killed)).toEqual([true, true, false]);
  expect(runs[2].command).toContain("--resume c1");
  expect(runs[2].frames.find((frame) => frame.request?.subtype === "initialize")).not.toMatchObject({ request: { sdkMcpServers: ["koi"] } });
  await session.doDestroy();
});

test("a host tool's call reaches the host with every key the CLI sent, also the ones its schema does not know: the server strips nothing", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, mcpRequest("call", "tools/call", { name: "lookup", arguments: { query: "koi", machine: "this", harness: "opencode" } })].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ ...turnOf("go", parts), tools: [lookup] });
  await until(() => parts.some((part) => part.type === "tool-call"));
  const call = parts.find((part) => part.type === "tool-call");
  if (call?.type !== "tool-call") throw new Error("no call");
  // The host's schema decides (`host/tools.ts` refuses the unknown keys with the valid ones named); the adapter never drops them.
  expect(JSON.parse(call.input)).toEqual({ query: "koi", machine: "this", harness: "opencode" });
  runs[0].send(result("r1"));
  await control.done;
  await session.doDestroy();
});

test("a changed schema, description or annotation reaches the CLI on the next turn: the stale CLI is closed and the new one lists the new tool", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, mcpRequest(`list-${runs.length}`, "tools/list"), result("r")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const turn = async (tools: HostToolSpec[]) => void await (await session.doPromptTurn({ ...turnOf("go", []), tools })).done;
  const listed = (index: number) => (mcpReply(runs[index], `list-${index + 1}`) as { mcp_response: { result: { tools: { description: string; annotations?: object; inputSchema: { properties: Record<string, unknown> } }[] } } } | undefined)?.mcp_response.result.tools[0];
  await turn([lookup]);
  await waitFor(() => listed(0) !== undefined);
  expect(Object.keys(listed(0)?.inputSchema.properties ?? {})).toEqual(["query"]);
  // The schema gains a field: the first CLI keeps its old list, so a new one is opened, and its list is the new schema.
  const wider = { ...lookup, inputSchema: { ...lookup.inputSchema, properties: { ...lookup.inputSchema.properties, scope: { type: "string" as const } } } };
  await turn([wider]);
  await waitFor(() => listed(1) !== undefined);
  expect(runs.map((run) => run.killed)).toEqual([true, false]);
  expect(Object.keys(listed(1)?.inputSchema.properties ?? {})).toEqual(["query", "scope"]);
  // A changed annotation alone is a change too.
  await turn([{ ...wider, annotations: { title: "Look", readOnlyHint: true } }]);
  await waitFor(() => listed(2) !== undefined);
  expect(runs.length).toBe(3);
  expect(listed(2)?.annotations).toMatchObject({ readOnlyHint: true });
  await session.doDestroy();
});

test("Claude gets the delegation tools as T3 Code's contract on its in-process server, pre-approved, with the instructions appended to its system prompt", async () => {
  const specs = await toolSpecs(delegationTools(stubDelegation(), "s"));
  const { sandbox, runs } = fakeClaude((frame, run) => frame.type === "user" && [init, mcpRequest("list", "tools/list"), result("r1")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const instructions = delegationInstructions("claude-code");
  await (await session.doPromptTurn({ ...turnOf("go", []), tools: specs, instructions })).done;
  await waitFor(() => mcpReply(runs[0], "list") !== undefined);
  const listed = (mcpReply(runs[0], "list") as { mcp_response: { result: { tools: { name: string; description: string; annotations?: object; inputSchema: { properties: Record<string, unknown> } }[] } } }).mcp_response.result.tools;
  const contract = await contractSnapshot();
  expect(listed.map((tool) => tool.name)).toEqual(Object.keys(contract));
  for (const tool of listed) {
    const expected = contract[tool.name];
    expect(tool.description).toBe(expected.description);
    // T3's annotations reach the CLI with the tool.
    expect(tool.annotations).toMatchObject(expected.annotations ?? {});
    expect(Object.keys(tool.inputSchema.properties).sort()).toEqual(Object.keys(z.object({ properties: z.record(z.string(), z.unknown()) }).parse(expected.inputSchema).properties).sort());
  }
  // "Don't ask" would deny the tools before the host is asked, so the CLI is told they are allowed.
  for (const name of Object.keys(contract)) expect(runs[0].command).toContain(`mcp__koi__${name}`);
  expect(runs[0].command).toContain("--allowedTools");
  expect(runs[0].command).toContain("--append-system-prompt");
  expect(runs[0].command).toContain("## Koi delegation");
  await session.doDestroy();
});

const subtypes = (run: Run) => run.frames.flatMap((frame) => (frame.type === "control_request" && frame.request ? [frame.request.subtype] : []));
const echoed = (uuid: string) => ({ type: "user", isReplay: true, uuid, session_id: "c1", parent_tool_use_id: null, message: { role: "user", content: "x" } });

test("Claude reads a held steer now by moving the running commands to the background: no interrupt, one turn, one result", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    if (frame.uuid) return;
    [init, ...saying("m1", "Working")].forEach(run.send);
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn(turnOf("one", parts));
  await until(() => parts.some((part) => part.type === "text-delta"));
  const steer = Promise.resolve(control.submitUserMessage?.("change course")).then(() => "taken", () => "refused");
  await until(() => prompted(runs[0]).includes("change course"));
  await control.deliverNow?.();
  expect(subtypes(runs[0]).filter((subtype) => subtype === "background_tasks" || subtype === "interrupt")).toEqual(["background_tasks"]);
  // The CLI reads it at the end of the step it was in, and answers once.
  const uuid = runs[0].frames.find((frame) => frame.type === "user" && frame.uuid)?.uuid ?? "";
  [echoed(uuid), ...saying("m2", " then course"), result("r1")].forEach(runs[0].send);
  await control.done;
  expect(await steer).toBe("taken");
  expect(words(parts)).toBe("Working then course");
  expect(parts.filter((part) => part.type === "finish").map((part) => part.type === "finish" && part.finishReason.unified)).toEqual(["stop"]);
  await session.doDestroy();
});

test("a steer's images go to Claude in its streamed user message, as a prompt's do", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    if (frame.uuid) return;
    [init, ...saying("m1", "Working")].forEach(run.send);
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn(turnOf("one", parts));
  await until(() => parts.some((part) => part.type === "text-delta"));
  const steer = Promise.resolve(control.submitUserMessage?.({ role: "user", content: [{ type: "text", text: "like this" }, { type: "image", image: "data:image/png;base64,iVBORw0KGgo=", mediaType: "image/png" }] })).then(() => "taken", () => "refused");
  await until(() => runs[0].frames.some((frame) => frame.type === "user" && frame.uuid));
  const frame = runs[0].frames.find((each) => each.type === "user" && each.uuid);
  expect(frame?.message?.content).toEqual([{ type: "text", text: "like this" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }]);
  // One it cannot read is refused before it is sent, so the turn does not wait for its echo to end.
  expect(() => control.submitUserMessage?.({ role: "user", content: [{ type: "image", image: "data:image/bmp;base64,Qk0=", mediaType: "image/bmp" }] })).toThrow();
  [echoed(frame?.uuid ?? ""), ...saying("m2", " done"), result("r1")].forEach(runs[0].send);
  await control.done;
  expect(await steer).toBe("taken");
  await session.doDestroy();
});

test("Claude with nothing to move interrupts the step and reads the held steer next: the cut step's result is not the turn's end, and the turn's usage is one result's", async () => {
  const { sandbox, runs } = fakeClaude((frame, run) => {
    if (frame.uuid) return;
    [init, ...saying("m1", "Writing")].forEach(run.send);
  }, false);
  const session = await createClaudeCode().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn(turnOf("one", parts));
  await until(() => parts.some((part) => part.type === "text-delta"));
  const steer = Promise.resolve(control.submitUserMessage?.("change course")).then(() => "taken", () => "refused");
  await until(() => prompted(runs[0]).includes("change course"));
  await control.deliverNow?.();
  expect(subtypes(runs[0]).filter((subtype) => subtype === "background_tasks" || subtype === "interrupt")).toEqual(["background_tasks", "interrupt"]);
  // The CLI ends the cut step with an error result; the steer's echo may come before it (the harder order) or after.
  const uuid = runs[0].frames.find((frame) => frame.type === "user" && frame.uuid)?.uuid ?? "";
  runs[0].send(echoed(uuid));
  runs[0].send({ ...result("cut"), subtype: "error_during_execution", is_error: true, errors: [] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(parts.some((part) => part.type === "finish" || part.type === "error")).toBe(false);
  [...saying("m2", "New course"), result("r1")].forEach(runs[0].send);
  await control.done;
  expect(await steer).toBe("taken");
  expect(parts.some((part) => part.type === "error")).toBe(false);
  expect(parts.filter((part) => part.type === "finish")).toHaveLength(1);
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  // The CLI was never closed: no new process, no second turn.
  expect(runs.length).toBe(1);
  expect(runs[0].killed).toBe(false);
  await session.doDestroy();
});

const requestOf = (id: string, usage: object) => ({
  type: "assistant", uuid: `a${id}`, session_id: "c1", parent_tool_use_id: null, message: { id, role: "assistant", content: [{ type: "text", text: "ok" }], usage },
});
const boundary = { type: "system", subtype: "compact_boundary", uuid: "b1", session_id: "c1", compact_metadata: { trigger: "manual", pre_tokens: 280_000, post_tokens: 9_000 } };

test("a turn's finish says what its last request to the model wrote to the cache, which a compaction clears", async () => {
  const written = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 200_000, cache_creation_input_tokens: 80_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 80_000 } };
  const cached = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 280_000, cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } };
  const replies = [[requestOf("m1", written)], [requestOf("m2", cached)], [requestOf("m3", written), boundary]];
  let turns = 0;
  const { sandbox } = fakeClaude((_frame, run) => {
    run.send(init);
    replies[turns++].forEach(run.send);
    run.send(result(`r${turns}`));
  });
  const session = await createClaudeCode().doStart(start(sandbox));
  const finishOf = async () => {
    const parts: HarnessV1StreamPart[] = [];
    await (await session.doPromptTurn(turnOf("go", parts))).done;
    const finish = parts.at(-1);
    return finish?.type === "finish" ? finish.harnessMetadata?.["claude-code"] : undefined;
  };
  try {
    const first = await finishOf();
    expect(first?.lastRequest).toEqual({ tokens: 280_150, cacheWrite5m: 0, cacheWrite1h: 80_000 });
    expect(first && claudePromptCache(first)).toEqual({ ttlMs: 3_600_000, tokens: 280_150 });
    // A request served wholly from the cache wrote nothing: its life is unknown.
    const second = await finishOf();
    expect(second?.lastRequest).toEqual({ tokens: 280_150, cacheWrite5m: 0, cacheWrite1h: 0 });
    expect(second && claudePromptCache(second)).toBeUndefined();
    // A compaction ends in a summary that is no cached prompt.
    expect((await finishOf())?.lastRequest).toBeUndefined();
  } finally {
    await session.doDestroy();
  }
});

test("Claude compacts with its own /compact, as a turn the host opens for the compaction, not a wake", async () => {
  const { sandbox, runs } = fakeClaude((_frame, run) => [init, boundary, result("r1")].forEach(run.send));
  const session = await createClaudeCode().doStart(start(sandbox));
  const own: HarnessV1StreamPart[] = [];
  const reasons: (string | undefined)[] = [];
  let driven = false;
  session.observeUnprompted({
    part: () => {},
    turn: (reason) => (reasons.push(reason), { emit: (part) => void own.push(part), abortSignal: undefined, drive: () => void (driven = true) }),
  });
  try {
    await session.doCompact("keep the plan", { model: "opus" });
    expect(reasons).toEqual(["compaction"]);
    expect(prompted(runs[0])).toEqual(["/compact keep the plan"]);
    expect(driven).toBe(true);
    expect(own.map((part) => part.type)).toEqual(["stream-start", "compaction", "finish-step", "finish"]);
    expect(own.find((part) => part.type === "compaction")).toMatchObject({ trigger: "manual", tokensBefore: 280_000, tokensAfter: 9_000 });
  } finally {
    await session.doDestroy();
  }
});
