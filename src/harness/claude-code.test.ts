import { expect, test } from "nsh/test";
import { allowForSession, toolResult } from "./claude-code";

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
