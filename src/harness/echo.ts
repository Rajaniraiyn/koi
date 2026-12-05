// A harness that bills nothing, for tests and previews: it echoes the prompt,
// then calls a typed bash tool that waits for approval. A message sent
// mid-turn (steering) is taken in once the tool is answered, as Claude takes
// one in after a tool's result, and echoed; the tool's output says how it was
// allowed and in which permission mode. `/rename <title>` names the session,
// as an agent reports its own title; `/fail` fails the turn, as an agent that
// errs does. Each turn reports a made-up usage and cost, as Claude Code does.
import { claudeCodeTools, claudePermissionModes } from "./claude-code";
import type { LanguageModelV4Usage } from "@ai-sdk/provider";
import type { ClaudeCodeFinishMetadata } from "./claude-code";
import { defineHarness, finishTurn, noHostTools, promptContent, startTurn } from "./define";

/** What every echo turn reports it used: 12,400 tokens (2,000 of them read from the cache, 300 reasoning), for 8 cents. */
export const echoUsage: LanguageModelV4Usage = {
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
      let decide!: (answer: Answer) => void;
      const steers: { text: string; taken: () => void }[] = [];
      startTurn(options, "echo");
      const text = promptContent(options.prompt);
      const rename = typeof text === "string" && /^\/rename (.+)/.exec(text);
      if (rename) events.title(rename[1]);
      if (text === "/fail") {
        emit({ type: "error", error: new Error("The agent stopped: echo failed on purpose") });
        finishTurn(emit, { unified: "error", raw: "error" });
        return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
      }
      emit({ type: "text-start", id: "t" });
      emit({ type: "text-delta", id: "t", delta: `echo: ${typeof text === "string" ? text : JSON.stringify(text)}` });
      emit({ type: "text-end", id: "t" });
      emit({ type: "tool-input-start", id: "c", toolName: "bash", providerExecuted: true });
      emit({ type: "tool-input-delta", id: "c", delta: `{"command":` });
      emit({ type: "tool-input-delta", id: "c", delta: `"ls"}` });
      emit({ type: "tool-input-end", id: "c" });
      emit({ type: "tool-call", toolCallId: "c", toolName: "bash", input: `{"command":"ls"}`, providerExecuted: true });
      emit({ type: "tool-approval-request", approvalId: "a", toolCallId: "c" });
      const done = new Promise<Answer>((resolve) => (decide = resolve)).then(async ({ approved, session }) => {
        const stdout = [session ? "ran for the session" : "ran", mode === "default" ? "" : `in ${mode}`].filter(Boolean).join(" ");
        emit({ type: "tool-result", toolCallId: "c", toolName: "bash", result: approved ? { stdout, stderr: "", interrupted: false } : "denied", isError: !approved });
        for (const [index, { text, taken }] of steers.entries()) {
          taken();
          await new Promise((resolve) => setTimeout(resolve)); // its steering-message comes first
          emit({ type: "text-start", id: `s${index}` });
          emit({ type: "text-delta", id: `s${index}`, delta: `steered: ${text}` });
          emit({ type: "text-end", id: `s${index}` });
        }
        finishTurn(emit, { unified: "stop", raw: "stop" }, echoUsage, echoMetadata(start.sessionId));
      });
      return {
        done,
        submitToolApproval: async (answer: Answer) => decide(answer),
        submitUserMessage: (text: string) => new Promise<void>((taken) => steers.push({ text, taken })),
        submitToolResult: noHostTools,
      };
    },
    setPermissionMode(next) {
      mode = next;
    },
    state: () => ({}),
    close() {},
  };
}, { builtinTools: { bash: claudeCodeTools.bash }, supportsBuiltinToolApprovals: true, permissionModes: claudePermissionModes });

/** Each agent's echo, listing models shaped like the real ones (an older version of a family among them). */
const listing = (models: { id: string; label: string; isDefault?: boolean }[]): typeof echo => ({ ...echo, models: async () => models });
export const echoHarnesses = {
  "claude-code": { harness: listing([{ id: "default", label: "Default (recommended)" }, { id: "opus", label: "Opus 5.5" }, { id: "sonnet", label: "Sonnet 5.5" }, { id: "claude-opus-4-7", label: "Opus 4.7" }]) },
  codex: { harness: listing([{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true }, { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" }, { id: "gpt-6-sol", label: "GPT-6-Sol" }]) },
};

/** Streams `words` words of text, one every `pace` ms, then a finished bash call: a long turn to open, watch and reconnect mid-stream. */
export const slow = (words = 20, pace = 25) =>
  defineHarness("slow", (start) => ({
    async promptTurn(options) {
      const { emit } = options;
      const wait = () => new Promise((resolve) => setTimeout(resolve, pace));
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
