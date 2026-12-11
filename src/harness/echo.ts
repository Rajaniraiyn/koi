// A harness that bills nothing, for tests and previews: echoes the prompt, then calls a bash tool that waits for approval.
// A steer is taken in once the tool is answered. Commands: `/rename <title>`, `/fail`, `/exit` (non-zero exits), `/tools`
// (one call of every other kind), `/agents` (a Claude and a Codex subagent), `/background` (a Claude agent that goes on after
// the turn, then the agent's own reply; `/background 3 together quiet fail` varies it; `/background ask` has the agent ask
// the user while no turn is open), `/plan` (a to-do list), `/ask [text|choice|multi|secret]` (asks the user questions, then
// echoes the answers). Results go through the real adapters' mapping.
import { deferred } from "../lib/deferred";
import { sleep } from "../lib/sleep";
import { claudePermissionModes } from "./claude-code";
import { toolResult as claudeResult } from "./claude-content";
import { subagentSteps } from "./claude-subagents";
import { claudeCodeTools } from "./claude-tools";
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { JSONValue, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { ClaudeCodeFinishMetadata } from "./claude-code";
import { toolResult as codexResult } from "./codex-items";
import { codexTools } from "./codex-tools";
import { wakeOption } from "./settings";
import { adapterTurn, type Ask, defineHarness, type Emit, finishTurn, type HarnessModel, nestUnder, noHostTools, promptContent, type PromptTurnOptions, type SlashCommand, startTurn, subagentPart, type Unprompted } from "./define";
import { answerText, type Answers, type Question } from "./question";

/** What every echo turn reports it used: 12,400 tokens (2,000 of them read from the cache, 300 reasoning), for 8 cents. */
const echoUsage: LanguageModelV4Usage = {
  inputTokens: { total: 11_200, noCache: 9_200, cacheRead: 2_000, cacheWrite: 0 },
  outputTokens: { total: 1_200, text: 900, reasoning: 300 },
};
const echoMetadata = (sessionId: string): { "claude-code": ClaudeCodeFinishMetadata } => ({ "claude-code": { sessionId, costUsd: 0.08, durationMs: 1000, numTurns: 1 } });

type Answer = { approved: boolean; session?: boolean };

/** Streams an echo, then a tool call that waits for approval. */
export const echo = defineHarness("echo", (start, _resumed, events) => {
  let mode: string = "default";
  return {
    async promptTurn(options) {
      const { emit } = options;
      const steers: { text: string; taken: () => void }[] = [];
      let immediate = 0;
      startTurn(options, options.model ?? "echo");
      const text = promptContent(options.prompt);
      const rename = typeof text === "string" && /^\/rename (.+)/.exec(text);
      if (rename) events.title(rename[1]);
      if (text === "/fail") {
        emit({ type: "error", error: new Error("The agent stopped: echo failed on purpose") });
        finishTurn(emit, { unified: "error", raw: "error" });
        return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
      }
      if (text === "/agents") return agents(options.emit, start.sessionId);
      const flags = typeof text === "string" ? /^\/background(?: (.*))?$/.exec(text) : null;
      if (flags) return background(options.emit, events.unprompted, events.ask, start.sessionId, flags[1]?.split(" ") ?? []);
      const asked = typeof text === "string" ? /^\/ask(?: (\w+))?$/.exec(text) : null;
      if (asked) return asking(options, start.sessionId, asked[1]);
      if (text === "/exit" || text === "/tools") {
        (text === "/exit" ? exits : tools).forEach((part) => emit(part));
        finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(start.sessionId));
        return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
      }
      emit({ type: "text-start", id: "t" });
      emit({ type: "text-delta", id: "t", delta: `echo: ${typeof text === "string" ? text : JSON.stringify(text)}` });
      emit({ type: "text-end", id: "t" });
      const planned = text === "/plan";
      if (planned) plan(emit, "p1", ["in_progress", "pending", "pending"]);
      emit({ type: "tool-input-start", id: "c", toolName: "bash", providerExecuted: true });
      emit({ type: "tool-input-delta", id: "c", delta: `{"command":` });
      emit({ type: "tool-input-delta", id: "c", delta: `"ls"}` });
      emit({ type: "tool-input-end", id: "c" });
      emit({ type: "tool-call", toolCallId: "c", toolName: "bash", input: `{"command":"ls"}`, providerExecuted: true });
      emit({ type: "tool-approval-request", approvalId: "a", toolCallId: "c" });
      const { promise: decision, resolve: decide } = deferred<Answer>();
      const done = decision.then(async ({ approved, session }) => {
        const stdout = [session ? "ran for the session" : "ran", mode === "default" ? "" : `in ${mode}`].filter(Boolean).join(" ");
        emit({ type: "tool-result", toolCallId: "c", toolName: "bash", result: approved ? { stdout, stderr: "", interrupted: false } : "denied", isError: !approved });
        if (planned) plan(emit, "p2", ["completed", "in_progress", "pending"]);
        // As a real agent does: the call's result is followed by words that close the reply.
        emit({ type: "text-start", id: "d" });
        emit({ type: "text-delta", id: "d", delta: approved ? "Ran it." : "Skipped it, as asked." });
        emit({ type: "text-end", id: "d" });
        for (const [index, { text, taken }] of steers.entries()) {
          taken();
          await sleep(0); // its steering-message comes first
          emit({ type: "text-start", id: `s${index}` });
          emit({ type: "text-delta", id: `s${index}`, delta: `steered: ${text}` });
          emit({ type: "text-end", id: `s${index}` });
        }
        finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(start.sessionId));
      });
      return {
        done,
        submitToolApproval: async (answer: Answer) => decide(answer),
        submitUserMessage: (message) => new Promise<void>((taken) => {
          const content = promptContent(message);
          steers.push({ text: typeof content === "string" ? content : JSON.stringify(content), taken });
        }),
        // As Claude's: the held steers are read at once, mid-step, and the turn goes on.
        async deliverNow() {
          for (const { text, taken } of steers.splice(0)) {
            taken();
            await sleep(0);
            const id = `n${++immediate}`;
            emit({ type: "text-start", id });
            emit({ type: "text-delta", id, delta: `steered now: ${text}` });
            emit({ type: "text-end", id });
          }
        },
        submitToolResult: noHostTools,
      };
    },
    setPermissionMode(next) {
      mode = next;
    },
    state: () => ({}),
    close() {},
  };
}, { builtinTools: echoTools(), supportsBuiltinToolApprovals: true, supportsSessionApprovals: true, interrupts: true, permissionModes: claudePermissionModes, commands: async () => echoCommands });

/** What `/ask` asks: a choice (with an "other"), a multi-select that may stay empty, and a line of text; one of them with the kind named. */
const askQuestions: Record<string, Question> = {
  choice: { id: "approach", header: "Approach", question: "Which approach should I take?", options: [
    { label: "Refactor first", description: "Clean up the module, then add the feature." },
    { label: "Add the feature", description: "Leave the module as it is.", preview: "export function feature() {\n  return true;\n}" },
  ], multiSelect: false, allowCustom: true, required: true },
  multi: { id: "checks", header: "Checks", question: "Which checks should run?", options: [
    { label: "Types", description: "Type-check the project." }, { label: "Lint" }, { label: "Tests", description: "Run the unit tests." },
  ], multiSelect: true, allowCustom: false, required: false },
  text: { id: "branch", header: "Branch", question: "What should the branch be called?", options: [], multiSelect: false, allowCustom: true, required: true },
  secret: { id: "token", header: "Token", question: "Paste the API token to use.", options: [], multiSelect: false, allowCustom: true, required: true, secret: true },
};

/** The echo's words for what the user answered. */
const sayAnswers = (questions: readonly Question[], answers: Answers) =>
  questions.map(({ id, header }) => `${header}: ${answerText(answers[id]) || "none"}`).join("; ");

/** `/ask [kind]`: the turn asks its questions and, once answered, echoes the answers (or says it was skipped). */
function asking(options: PromptTurnOptions, sessionId: string, kind?: string) {
  const run = adapterTurn(options);
  const one = kind && Object.hasOwn(askQuestions, kind) ? askQuestions[kind] : undefined;
  const questions = one ? [one] : [askQuestions.choice, askQuestions.multi, askQuestions.text];
  const say = (id: string, words: string) => (run.emit({ type: "text-start", id }), run.emit({ type: "text-delta", id, delta: words }), run.emit({ type: "text-end", id }));
  say("a", "I need a few answers first.");
  void run.ask(questions).then((reply) => {
    say("b", "answers" in reply ? `Got it. ${sayAnswers(questions, reply.answers)}` : "Skipped, so I will pick for you.");
    run.finish({ unified: "stop", raw: "stop" }, echoUsage, echoMetadata(sessionId));
  });
  return { done: run.done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
}

/** The slash commands every echo lists: one of each kind. */
export const echoCommands: SlashCommand[] = [
  { name: "compact", description: "Clear the conversation but keep a summary", kind: "builtin" },
  { name: "review", description: "Review the uncommitted changes", argumentHint: "[focus]", kind: "command" },
  { name: "pdf", description: "Read and write PDF files", kind: "skill" },
  { name: "Explore", description: "Searches the codebase", kind: "agent" },
];

/** `/plan`'s to-do list (Claude Code's TodoWrite, as its adapter maps it), its three steps in `states`. */
function plan(emit: Emit, toolCallId: string, states: ("pending" | "in_progress" | "completed")[]) {
  const steps = [["Read the code", "Reading the code"], ["Fix the bug", "Fixing the bug"], ["Test it", "Testing it"]];
  const todos = steps.map(([content, activeForm], index) => ({ content, activeForm, status: states[index] }));
  call(toolCallId, "TodoWrite", { todos }, claudeResult("TodoWrite", block(""), { oldTodos: [], newTodos: todos })).forEach((part) => emit(part));
}

/** Claude Code's tools, and Codex's own. */
function echoTools() {
  return { ...claudeCodeTools, fileChange: codexTools.fileChange, update_plan: codexTools.update_plan, spawnAgent: codexTools.spawnAgent };
}

/** A finished call: its input, then its result as the adapter maps it. */
function call(toolCallId: string, toolName: string, input: object, { result, isError }: { result: NonNullable<JSONValue>; isError: boolean }, dynamic?: boolean): HarnessV1StreamPart[] {
  return [
    { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input), providerExecuted: true, dynamic },
    { type: "tool-result", toolCallId, toolName, result, isError, dynamic },
  ];
}
const text = (id: string, words: string): HarnessV1StreamPart[] => [{ type: "text-start", id }, { type: "text-delta", id, delta: words }, { type: "text-end", id }];
/** A Claude Code tool result block, as the CLI sends it. */
const block = (content: string, isError = false) => ({ type: "tool_result" as const, tool_use_id: "", content, is_error: isError });
/** A Codex command item, finished. */
const command = (id: string, cmd: string, status: "completed" | "failed" | "declined", aggregatedOutput: string | null, exitCode: number | null) => ({
  type: "commandExecution" as const, id, command: cmd, cwd: "/work", pluginId: null, scriptPath: null, processId: null, source: "agent" as const,
  status, commandActions: [], aggregatedOutput, exitCode, durationMs: 10,
});

/** `/exit`: a command each agent ran that exited 2, its output in the terminal, and one that exited 1 with none. */
const exits: HarnessV1StreamPart[] = [
  ...text("t", "Both builds failed."),
  ...call("x1", "bash", { command: "make tsllvm" }, codexResult(command("x1", "make tsllvm", "failed", "# tsllvm\n\nerror: no rule to make target\n", 2))),
  ...call("x2", "bash", { command: "cargo build" }, claudeResult("Bash", block("Exit code 2\nerror[E0425]: cannot find value `x`", true), undefined)),
  ...call("x3", "bash", { command: "false" }, codexResult(command("x3", "false", "failed", "", 1))),
];

/** `/tools`: every other kind of call, once, and a failed edit and MCP call. */
const tools: HarnessV1StreamPart[] = [
  { type: "reasoning-start", id: "r" },
  { type: "reasoning-delta", id: "r", delta: "**Looking around**\n\nThe `src` folder first." },
  { type: "reasoning-end", id: "r" },
  ...call("g", "grep", { pattern: "TODO" }, claudeResult("Grep", block(""), { mode: "files_with_matches", numFiles: 2, filenames: ["src/a.ts", "src/b.ts"] })),
  ...call("f", "glob", { pattern: "*.md" }, claudeResult("Glob", block(""), { durationMs: 1, numFiles: 0, filenames: [], truncated: false })),
  ...call("w", "webSearch", { query: "nsh terminal" }, claudeResult("WebSearch", block(""), { query: "nsh terminal", durationSeconds: 1, results: [{ tool_use_id: "s", content: [{ title: "Terminal docs", url: "https://example.com/terminal" }] }, "One page matched."] })),
  ...call("p", "WebFetch", { url: "https://example.com", prompt: "Summarize" }, claudeResult("WebFetch", block(""), { bytes: 10, code: 200, codeText: "OK", result: "A **short** summary.", durationMs: 5, url: "https://example.com" })),
  ...call("e", "edit", { file_path: "src/a.ts", old_string: "a", new_string: "b" }, claudeResult("Edit", block("<tool_use_error>String to replace not found in file.</tool_use_error>", true), undefined)),
  ...call("t1", "TodoWrite", { todos: [{ content: "Read the code", activeForm: "Reading the code", status: "completed" }, { content: "Fix the bug", activeForm: "Fixing the bug", status: "in_progress" }, { content: "Test it", activeForm: "Testing it", status: "pending" }] }, claudeResult("TodoWrite", block(""), { oldTodos: [], newTodos: [] })),
  ...call("t2", "update_plan", { explanation: null, plan: [{ step: "Ship it", status: "inProgress" }] }, { result: { plan: [] }, isError: false }),
  ...call("m1", "mcp__docs__lookup", { topic: "terminal" }, claudeResult("mcp__docs__lookup", block(""), [{ type: "text", text: "Terminal shows a command's output." }]), true),
  ...call("m2", "mcp__docs__broken", { topic: "x" }, claudeResult("mcp__docs__broken", block("MCP error -32000: Connection closed", true), undefined), true),
];

/** Each agent's echo, listing models shaped like the real ones (an older version of a family among them). */
const listing = (models: HarnessModel[], waking = false): typeof echo => ({
  ...echo,
  models: async () => models,
  // Codex does not wake its agent when a child ends, so the host can, when asked.
  ...(waking ? { wakeOption: wakeOption.id, options: [wakeOption] } : {}),
});
export const echoHarnesses = {
  "claude-code": { harness: listing([
    { id: "default", label: "Default (recommended)" },
    { id: "opus", label: "Opus 5.5", isDefault: true, effortLevels: ["low", "medium", "high"] },
    { id: "sonnet", label: "Sonnet 5.5", effortLevels: ["low"] },
    { id: "claude-opus-4-7", label: "Opus 4.7" },
  ]) },
  codex: { harness: listing([{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true }, { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" }, { id: "gpt-6-sol", label: "GPT-6-Sol" }], true) },
};

/** Streams `words` words of text, one every `pace` ms, then a finished bash call: a long turn to open, watch and reconnect mid-stream. */
export const slow = (words = 20, pace = 25) =>
  defineHarness("slow", (start) => ({
    async promptTurn(options) {
      const { emit } = options;
      const wait = () => sleep(pace);
      startTurn(options, "slow");
      const done = (async () => {
        emit({ type: "text-start", id: "t" });
        for (let i = 0; i < words; i++) (await wait(), emit({ type: "text-delta", id: "t", delta: `w${i} ` }));
        emit({ type: "text-end", id: "t" });
        emit({ type: "tool-input-start", id: "c", toolName: "bash", providerExecuted: true });
        for (const piece of ['{"comm', 'and":"l', 's"}']) (await wait(), emit({ type: "tool-input-delta", id: "c", delta: piece }));
        emit({ type: "tool-input-end", id: "c" });
        emit({ type: "tool-call", toolCallId: "c", toolName: "bash", input: '{"command":"ls"}', providerExecuted: true });
        await wait();
        emit({ type: "tool-result", toolCallId: "c", toolName: "bash", result: { stdout: "a", stderr: "", interrupted: false }, isError: false });
        emit({ type: "text-start", id: "u" });
        emit({ type: "text-delta", id: "u", delta: "done" });
        emit({ type: "text-end", id: "u" });
        finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(start.sessionId));
      })();
      return { done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }), { builtinTools: { bash: claudeCodeTools.bash }, permissionModes: claudePermissionModes });

/** Both agents as `slow`. */
export const slowHarnesses = (words?: number, pace?: number) => ({ "claude-code": { harness: slow(words, pace) }, codex: { harness: slow(words, pace) } });

/**
 * `/agents`: Claude's Agent call "a1" (an Explore agent that reads a file, says what it found, then runs a command that
 * waits for approval) and Codex's spawned agent "s1" (which runs a command and ends), their steps a little apart.
 */
function agents(emit: Emit, sessionId: string) {
  const pause = (ms = 30) => sleep(ms);
  const steps = subagentSteps(emit, new Map());
  const { promise: answer, resolve: decide } = deferred<boolean>();
  const done = (async () => {
    emit({ type: "text-start", id: "t" });
    emit({ type: "text-delta", id: "t", delta: "Two agents will look." });
    emit({ type: "text-end", id: "t" });
    const input = { description: "Find the login bug", subagent_type: "Explore", prompt: "Find where the login form posts, and why it fails." };
    emit({ type: "tool-call", toolCallId: "a1", toolName: "Agent", input: JSON.stringify(input), providerExecuted: true });
    steps.started("a1", "Agent", input);
    steps.task({ subtype: "task_started", task_id: "k1", tool_use_id: "a1", description: input.description, subagent_type: "Explore", prompt: input.prompt });
    // Codex's spawned agent, as its adapter maps it.
    emit({ type: "tool-call", toolCallId: "s1", toolName: "spawnAgent", input: JSON.stringify({ prompt: "Check the tests", model: "gpt-6.2-sol", reasoningEffort: null }), providerExecuted: true });
    emit(subagentPart("s1", { status: "running", prompt: "Check the tests", model: "gpt-6.2-sol", description: "tester" }));
    emit({ type: "tool-result", toolCallId: "s1", toolName: "spawnAgent", result: { status: "completed", receiverThreadIds: ["th2"] }, isError: false });
    await pause();
    steps.said("a1", "u1", [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "/work/src/login.ts" } }]);
    steps.answered("a1", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "r1", content: "export function login() {}" }] } });
    for (const part of [
      { type: "tool-call", toolCallId: "x9", toolName: "bash", input: JSON.stringify({ command: "bun test" }), providerExecuted: true },
      { type: "tool-result", toolCallId: "x9", toolName: "bash", result: { output: "3 pass\n", exitCode: 0, status: "completed" }, isError: false },
    ] satisfies Parameters<Emit>[0][]) emit(nestUnder(part, "s1"));
    await pause();
    steps.said("a1", "u2", [{ type: "text", text: "The form posts to **/api/login**." }]);
    for (const part of [{ type: "text-start", id: "c1" }, { type: "text-delta", id: "c1", delta: "All tests pass." }, { type: "text-end", id: "c1" }] satisfies Parameters<Emit>[0][]) emit(nestUnder(part, "s1"));
    emit(subagentPart("s1", { status: "done", result: "All tests pass.", usage: { totalTokens: 900 } }));
    // A subagent's command asks before its message comes: its part comes first, then the approval.
    steps.asking("Bash", { command: "curl localhost:3000/api/login" }, "b1", "k1");
    emit({ type: "tool-approval-request", approvalId: "b1", toolCallId: "b1" });
    const approved = await answer;
    steps.said("a1", "u3", [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "curl localhost:3000/api/login" } }]);
    steps.answered("a1", {
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "b1", content: approved ? "401" : "The user denied this.", is_error: !approved }] },
    });
    for (const [id, command, content] of [["b2", "check parser", "Parser ready"], ["b3", "true", ""]]) {
      steps.said("a1", id, [{ type: "tool_use", id, name: "Bash", input: { command } }]);
      steps.answered("a1", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
    }
    await pause();
    steps.task({ subtype: "task_notification", task_id: "k1", tool_use_id: "a1", status: "completed", summary: "The login API answers 401.", output_file: "", usage: { total_tokens: 4200, tool_uses: 4, duration_ms: 3000 } });
    const output = { agentId: "k1", status: "completed", prompt: input.prompt, content: [{ type: "text", text: "The login API answers **401**: the token is not sent." }], totalToolUseCount: 4, totalDurationMs: 3000, totalTokens: 4200, usage: {} };
    const result = claudeResult("Agent", { type: "tool_result", tool_use_id: "a1", content: "", is_error: false }, output);
    const returned = { type: "tool-result", toolCallId: "a1", toolName: "Agent", ...result } as const;
    emit(returned);
    steps.returned(returned);
    emit({ type: "text-start", id: "e" });
    emit({ type: "text-delta", id: "e", delta: "Found it." });
    emit({ type: "text-end", id: "e" });
    finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(sessionId));
  })();
  return { done, submitToolApproval: async ({ approved }: Answer) => decide(approved), submitUserMessage: async () => {}, submitToolResult: noHostTools };
}

/** The agents `/background` launches, in order: each reads a file, reports, and the agent's own reply names its finding. */
const backgroundAgents = [
  { id: "bg1", task: "kb", description: "Audit the migrations", prompt: "List the migrations that touch users.", file: "/work/db/001.sql", content: "create table users", result: "One migration touches users.", reply: "The audit found one migration that touches users." },
  { id: "bg2", task: "kc", description: "Review the tests", prompt: "List the tests that miss a case.", file: "/work/test/users.test.ts", content: "test('creates a user')", result: "Two tests miss a case.", reply: "The review found two tests that miss a case." },
  { id: "bg3", task: "kd", description: "Check the docs", prompt: "List the docs that are stale.", file: "/work/docs/users.md", content: "# Users", result: "One page is stale.", reply: "The check found one stale page." },
];

/**
 * `/background [count] [together] [quiet] [fail]`: Claude's Agent calls "bg1".. (Explore agents, up to three) launched in
 * the background, so the turn ends with them running. Then, with no turn open, each one's progress, a step (a Read) and its
 * notification (`fail`: the first one fails), a little apart, and the agent's own reply to each (a turn nobody prompted).
 * `together`: the notifications come at once, and one reply names them all. `quiet`: the agent does not reply by itself,
 * as Codex does not when a child it spawned ends. `ask`: the first agent asks the user a question while no turn is open, and
 * reports what it was told.
 */
function background(emit: Emit, unprompted: Unprompted, ask: Ask, sessionId: string, flags: readonly string[]) {
  let open = true;
  const outside: Emit = (part) => (open ? emit(part) : unprompted.part(part));
  const steps = subagentSteps(outside, new Map());
  const count = Math.min(backgroundAgents.length, Number(flags.find((flag) => /^\d+$/.test(flag))) || 1);
  const agents = backgroundAgents.slice(0, count);
  const together = flags.includes("together");
  const quiet = flags.includes("quiet");
  const input = (agent: (typeof agents)[number]) => ({ description: agent.description, subagent_type: "Explore", prompt: agent.prompt, run_in_background: true });
  emit({ type: "text-start", id: "t" });
  emit({ type: "text-delta", id: "t", delta: `${count === 1 ? "An agent audits" : `${count} agents audit`} them in the background.` });
  emit({ type: "text-end", id: "t" });
  for (const agent of agents) {
    emit({ type: "tool-call", toolCallId: agent.id, toolName: "Agent", input: JSON.stringify(input(agent)), providerExecuted: true });
    steps.started(agent.id, "Agent", input(agent));
    steps.task({ subtype: "task_started", task_id: agent.task, tool_use_id: agent.id, description: agent.description, subagent_type: "Explore", prompt: agent.prompt, is_backgrounded: true });
    const launched = { type: "tool-result", toolCallId: agent.id, toolName: "Agent", ...claudeResult("Agent", { type: "tool_result", tool_use_id: agent.id, content: "", is_error: false }, { status: "async_launched", agentId: agent.task, description: agent.description, prompt: agent.prompt }) } as const;
    emit(launched);
    steps.returned(launched);
  }
  finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(sessionId));
  open = false;
  const reply = async (words: string) => {
    const sink = unprompted.turn();
    if (!sink) return;
    const finished = deferred<void>();
    startTurn({ ...sink, tools: [], skills: [] }, "echo");
    sink.drive({ done: finished.promise, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools });
    sink.emit({ type: "text-start", id: "r" });
    sink.emit({ type: "text-delta", id: "r", delta: words });
    sink.emit({ type: "text-end", id: "r" });
    finishTurn(sink.emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(sessionId));
    finished.resolve();
  };
  /** The agent asks which migrations to look at, and says what it was told. */
  const question = async (agent: (typeof agents)[number]) => {
    const reply = await ask([askQuestions.choice], { parent: agent.id });
    return "answers" in reply ? `Told: ${sayAnswers([askQuestions.choice], reply.answers)}` : "The question was skipped.";
  };
  const work = async (agent: (typeof agents)[number]) => {
    steps.task({ subtype: "task_progress", task_id: agent.task, tool_use_id: agent.id, description: agent.description, usage: { total_tokens: 1200, tool_uses: 1, duration_ms: 400 }, summary: "Reading the files" });
    steps.said(agent.id, `${agent.id}:u`, [{ type: "tool_use", id: `${agent.id}:r`, name: "Read", input: { file_path: agent.file } }]);
    steps.answered(agent.id, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: `${agent.id}:r`, content: agent.content }] } });
  };
  const finish = (agent: (typeof agents)[number], result = agent.result) =>
    steps.task({ subtype: "task_notification", task_id: agent.task, tool_use_id: agent.id, status: flags.includes("fail") && agent === agents[0] ? "failed" : "completed", summary: result, output_file: "", usage: { total_tokens: 2000, tool_uses: 2, duration_ms: 900 } });
  void (async () => {
    // As each agent's own turn, a little apart: the one after its reply is not begun until the reply is through.
    await sleep(30);
    if (together) {
      for (const agent of agents) await work(agent);
      await sleep(30);
      agents.forEach((agent) => finish(agent));
      await sleep(30);
      if (!quiet) await reply(agents.map((agent) => agent.reply).join(" "));
      return;
    }
    for (const agent of agents) {
      await work(agent);
      await sleep(30);
      finish(agent, flags.includes("ask") && agent === agents[0] ? await question(agent) : undefined);
      await sleep(30);
      if (!quiet) await reply(agent.reply);
      await sleep(30);
    }
  })();
  return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
}

/**
 * `flood`'s reply: `words` words of Markdown (headings, paragraphs, lists, code blocks) in `pieces` of about three
 * words (as Claude's deltas come), a finished Read (`fileLines` lines of output) or Bash call after every `every` words,
 * each in a text part of its own as Claude's messages are. `text` is all the words, for a test to compare.
 */
export function floodScript(words = 3000, every = 150, fileLines = 400) {
  const vocabulary = "the stream keeps every word it was given and shows them in order while the agent works through the files".split(" ");
  const blocks: ({ kind: "text"; pieces: string[] } | { kind: "tool"; index: number })[] = [];
  let pieces: string[] = [];
  let line = 0;
  for (let i = 0; i < words; i++) {
    const word = `${vocabulary[i % vocabulary.length]}${i}`;
    // A heading every 60 words, a list every 45, a code block every 100: the Markdown a long reply has.
    const lead = i % 100 === 50 ? "\n\n```ts\nconst x = " : i % 60 === 0 ? "\n\n## Part " : i % 45 === 0 ? "\n\n- " : i % 15 === 0 ? "\n\n" : " ";
    const tail = i % 100 === 50 ? ";\n```\n\n" : "";
    pieces.push(`${i === 0 ? "" : lead}${word}${tail}`);
    if ((i + 1) % every === 0 || i === words - 1) {
      blocks.push({ kind: "text", pieces: Array.from({ length: Math.ceil(pieces.length / 3) }, (_, n) => pieces.slice(n * 3, n * 3 + 3).join("")) });
      pieces = [];
      if (i < words - 1) blocks.push({ kind: "tool", index: line++ });
    }
  }
  const file = Array.from({ length: fileLines }, (_, n) => `export const line${n} = "${"x".repeat(60)}";`).join("\n");
  const text = blocks.flatMap((block) => (block.kind === "text" ? [block.pieces.join("")] : []));
  return { blocks, file, text };
}

/** Streams `floodScript`'s reply a piece every `pace` ms: a long, fast turn to measure and to check that it arrives whole. */
export const flood = (words = 3000, pace = 10, every = 150, fileLines = 400) =>
  defineHarness("flood", (start) => ({
    async promptTurn(options) {
      const { emit } = options;
      const wait = () => sleep(pace);
      startTurn(options, "flood");
      const { blocks, file } = floodScript(words, every, fileLines);
      const done = (async () => {
        let n = 0;
        for (const block of blocks) {
          if (block.kind === "text") {
            const id = `t${n++}`;
            emit({ type: "text-start", id });
            for (const piece of block.pieces) (await wait(), emit({ type: "text-delta", id, delta: piece }));
            emit({ type: "text-end", id });
            continue;
          }
          const id = `c${block.index}`;
          const read = block.index % 2 === 0;
          const input = read ? { file_path: `/work/src/file${block.index}.ts` } : { command: `bun test ${block.index}` };
          emit({ type: "tool-input-start", id, toolName: read ? "read" : "bash", providerExecuted: true });
          emit({ type: "tool-input-delta", id, delta: JSON.stringify(input) });
          emit({ type: "tool-input-end", id });
          emit({ type: "tool-call", toolCallId: id, toolName: read ? "read" : "bash", input: JSON.stringify(input), providerExecuted: true });
          await wait();
          const result = read
            ? { type: "text", file: { filePath: input.file_path ?? "", content: file, numLines: fileLines, startLine: 1, totalLines: fileLines } }
            : { stdout: file.slice(0, 4000), stderr: "", interrupted: false };
          emit({ type: "tool-result", toolCallId: id, toolName: read ? "read" : "bash", result, isError: false });
        }
        finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(start.sessionId));
      })();
      return { done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }), { builtinTools: { bash: claudeCodeTools.bash, read: claudeCodeTools.read }, permissionModes: claudePermissionModes });
