import { expect, test } from "nsh/test";
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { SandboxSession } from "./sandbox";
import { allowForSession, createClaudeCode } from "./claude-code";
import { toolResult } from "./claude-content";
import { subagentSteps } from "./claude-subagents";
import { createNshSandbox } from "./sandbox";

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
