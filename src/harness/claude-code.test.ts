import { expect, test } from "nsh/test";
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { SandboxSession } from "./sandbox";
import { createHost } from "../host";
import { localSystem } from "../host/system";
import { echoHarnesses, until as waitFor } from "../sync/testing";
import { allowForSession, createClaudeCode } from "./claude-code";
import { toolResult } from "./claude-content";
import { isSubagentEvent } from "./define";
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
type Frame = { type: string; request_id?: string; request?: { subtype: string }; uuid?: string; message?: { content: unknown } };
/** One `claude` process the fake ran: its command, what it was sent, whether it was killed. */
type Run = { command: string; frames: Frame[]; killed: boolean; send: (message: object) => void; exit: (code: number, stderr?: string) => void };

/**
 * A sandbox whose every `claude` is a fake CLI: it answers the SDK's control requests, and hands each user message to
 * `serve` with its run, to answer as the CLI would.
 */
function fakeClaude(serve: (frame: Frame, run: Run) => void) {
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
            if (frame.type === "control_request") run.send({ type: "control_response", response: { subtype: "success", request_id: frame.request_id, response: frame.request?.subtype === "interrupt" ? { still_queued: [] } : {} } });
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
