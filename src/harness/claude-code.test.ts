import { expect, test } from "nsh/test";
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk/browser";
import { allowForSession, subagentSteps, toolResult } from "./claude-code";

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
  const sdk = (message: object) => message as SDKMessage;
  steps.started("a1", "Agent", { description: "Look", subagent_type: "Explore", prompt: "Look around" });
  // A task of another kind (a background shell) is no subagent's.
  expect(steps.message(sdk({ type: "system", subtype: "task_started", task_id: "sh", tool_use_id: "bash1", description: "npm run dev" }))).toBe(true);
  steps.message(sdk({ type: "system", subtype: "task_started", task_id: "k1", tool_use_id: "a1", description: "Look", is_backgrounded: false }));
  // The main agent's own messages are not its.
  expect(steps.message(sdk({ type: "assistant", parent_tool_use_id: null, message: { content: [] } }))).toBe(false);
  steps.message(sdk({ type: "assistant", uuid: "u1", parent_tool_use_id: "a1", message: { content: [{ type: "text", text: "Hi" }, { type: "tool_use", id: "r1", name: "Read", input: { file_path: "/a" } }] } }));
  // A call that asks first is sent once.
  steps.asking("Bash", { command: "ls" }, "b1", "k1");
  steps.message(sdk({ type: "assistant", uuid: "u2", parent_tool_use_id: "a1", message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "ls" } }] } }));
  steps.message(sdk({ type: "user", parent_tool_use_id: "a1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "r1", content: "text" }] } }));
  steps.message(sdk({ type: "system", subtype: "task_notification", task_id: "k1", status: "failed", summary: "", output_file: "" }));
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
