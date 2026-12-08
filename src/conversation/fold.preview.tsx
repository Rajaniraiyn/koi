// A turn with all a fold folds, over a scripted harness that bills nothing: words on what it will do, two reads, an
// edit that fails then goes through, three plan writes, words before a command that waits for approval, then the
// answer. `/quick` only answers; `/long` reads 14 files, then answers. Two sessions ("First", "Second") to switch between; the shown one is the app's, so its
// commands (Mod+Alt+E) apply to it.
import { previewHost } from "../preview";
import type { JSONValue } from "@ai-sdk/provider";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { claudePermissionModes } from "../harness/claude-code";
import { toolResult } from "../harness/claude-content";
import { claudeCodeTools } from "../harness/claude-tools";
import { defineHarness, type Emit, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import "../app/commands";
import { openSession } from "../app/nav";
import { Conversation } from "./conversation";

const usage = { inputTokens: { total: 11_200, noCache: 9_200, cacheRead: 2_000, cacheWrite: 0 }, outputTokens: { total: 1_200, text: 900, reasoning: 300 } };
const block = (content: string, isError = false) => ({ type: "tool_result" as const, tool_use_id: "", content, is_error: isError });
const words = (emit: Emit, id: string, text: string) => {
  emit({ type: "text-start", id });
  emit({ type: "text-delta", id, delta: text });
  emit({ type: "text-end", id });
};
const call = (emit: Emit, toolCallId: string, toolName: string, input: object, result: { result: NonNullable<JSONValue>; isError: boolean }) => {
  emit({ type: "tool-call", toolCallId, toolName, input: JSON.stringify(input), providerExecuted: true });
  emit({ type: "tool-result", toolCallId, toolName, ...result });
};
const statuses = ["pending", "in_progress", "completed"] as const;
const plan = (emit: Emit, id: string, done: number) => {
  const steps = [["Read the loader", "Reading the loader"], ["Fix the path", "Fixing the path"], ["Run the tests", "Running the tests"]];
  const todos = steps.map(([content, activeForm], n) => ({ content, activeForm, status: statuses[n < done ? 2 : n === done ? 1 : 0] }));
  call(emit, id, "TodoWrite", { todos }, toolResult("TodoWrite", block(""), { oldTodos: [], newTodos: todos }));
};
const read = (emit: Emit, id: string, path: string) =>
  call(emit, id, "read", { file_path: path }, { result: { type: "text", file: { filePath: path, content: "export const x = 1;", numLines: 1, startLine: 1, totalLines: 1 } }, isError: false });

const scripted = defineHarness("scripted", (start) => ({
  async promptTurn(options) {
    const { emit } = options;
    startTurn(options, "scripted");
    const finish = () => finishTurn(emit, { unified: "stop", raw: "stop" }, usage, { "claude-code": { sessionId: start.sessionId, costUsd: 0.08, durationMs: 1000, numTurns: 1 } });
    if (promptContent(options.prompt) === "/quick") {
      words(emit, "q", "Yes: the loader reads `config.json` from the working folder.");
      finish();
      return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    }
    if (promptContent(options.prompt) === "/long") {
      for (let n = 0; n < 14; n++) read(emit, `l${n}`, `src/file${n}.ts`);
      words(emit, "l", "Read them all.");
      finish();
      return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    }
    if (promptContent(options.prompt) === "/groups") {
      read(emit, "g-read-a", "src/config.ts");
      read(emit, "g-read-b", "src/loader.ts");
      words(emit, "g-narration", "The config is ready to test.");
      for (const command of ["bun test config", "bun test loader"]) {
        call(emit, command, "bash", { command }, { result: { stdout: "1 pass", stderr: "", interrupted: false }, isError: false });
      }
      words(emit, "g-answer", "Both tests pass.");
      finish();
      return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    }
    if (promptContent(options.prompt) === "/output") {
      call(emit, "long-output", "bash", { command: "print long output" }, { result: {
        stdout: Array.from({ length: 100 }, (_, index) => `Output line ${index + 1}`).join("\n"), stderr: "", interrupted: false,
      }, isError: false });
      finish();
      return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    }
    words(emit, "t0", "I'll look at the config loader first.");
    plan(emit, "p1", 0);
    read(emit, "r1", "src/config.ts");
    read(emit, "r2", "src/loader.ts");
    plan(emit, "p2", 1);
    call(emit, "e1", "edit", { file_path: "src/loader.ts", old_string: "cwd()", new_string: "here" }, toolResult("Edit", block("<tool_use_error>String to replace not found in file.</tool_use_error>", true), undefined));
    const edit = { file_path: "src/loader.ts", old_string: "process.cwd()", new_string: "new URL(\".\", import.meta.url)" };
    call(emit, "e2", "edit", edit, toolResult("Edit", block(""), { filePath: edit.file_path, oldString: edit.old_string, newString: edit.new_string, originalFile: "", structuredPatch: [], userModified: false, replaceAll: false }));
    plan(emit, "p3", 2);
    words(emit, "t1", "Now the tests, which need to run a command.");
    emit({ type: "tool-call", toolCallId: "b1", toolName: "bash", input: JSON.stringify({ command: "bun test config" }), providerExecuted: true });
    emit({ type: "tool-approval-request", approvalId: "a1", toolCallId: "b1" });
    let decide = (_approved: boolean) => {};
    const done = new Promise<boolean>((resolve) => (decide = resolve)).then((approved) => {
      emit({ type: "tool-result", toolCallId: "b1", toolName: "bash", result: approved ? { stdout: "3 pass", stderr: "", interrupted: false } : "denied", isError: !approved });
      words(emit, "t2", "The loader now reads `config.json` beside itself, so the test passes from any folder.");
      finish();
    });
    return { done, submitToolApproval: async ({ approved }: { approved: boolean }) => decide(approved), submitUserMessage: async () => {}, submitToolResult: noHostTools };
  },
  state: () => ({}),
  close() {},
}), { builtinTools: { bash: claudeCodeTools.bash, read: claudeCodeTools.read, edit: claudeCodeTools.edit, TodoWrite: claudeCodeTools.TodoWrite }, supportsBuiltinToolApprovals: true, permissionModes: claudePermissionModes });

const host = previewHost({ harnesses: { "claude-code": { harness: scripted }, codex: { harness: scripted } } });
const sessions = signal<string[]>([]);
const shown = signal(0);
const show = (index: number) => {
  shown.set(index);
  const id = sessions()[index];
  if (id) openSession(host, id);
};
void Promise.all([host.createSession("/work"), host.createSession("/work")]).then((ids) => {
  sessions.set(ids);
  show(0);
});

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button accessibilityLabel="First" class="p-2" onPress={() => show(0)}>
        <Text>First</Text>
      </Button>
      <Button accessibilityLabel="Second" class="p-2" onPress={() => show(1)}>
        <Text>Second</Text>
      </Button>
    </View>
    <Each of={sessions()} key="index">
      {(id, index) => (
        <If when={shown() === index()}>
          <Conversation host={host} id={id()} />
        </If>
      )}
    </Each>
  </View>
));
