// Claude Code's tools as the UI sees them.
import type * as Tools from "@anthropic-ai/claude-agent-sdk/sdk-tools";
import type { ToolSet } from "ai";
import { common, native, toolNamer } from "./tools";

/** Bash's result: with the exit code of a command that exited non-zero, which the CLI reports only in its error's text. */
export type BashOutput = Tools.BashOutput & { exitCode?: number };

/** Claude Code's tools as the UI sees them, typed by the Agent SDK's own tool types: common names where the AI SDK has one. */
export const claudeCodeTools = {
  bash: common<Tools.BashInput, BashOutput>()("bash", "Bash", "bash"),
  read: common<Tools.FileReadInput, Tools.FileReadOutput>()("read", "Read", "readonly"),
  write: common<Tools.FileWriteInput, Tools.FileWriteOutput>()("write", "Write", "edit"),
  edit: common<Tools.FileEditInput, Tools.FileEditOutput>()("edit", "Edit", "edit"),
  grep: common<Tools.GrepInput, Tools.GrepOutput>()("grep", "Grep", "readonly"),
  glob: common<Tools.GlobInput, Tools.GlobOutput>()("glob", "Glob", "readonly"),
  webSearch: common<Tools.WebSearchInput, Tools.WebSearchOutput>()("webSearch", "WebSearch", "readonly"),
  WebFetch: native<Tools.WebFetchInput, Tools.WebFetchOutput>(),
  TodoWrite: native<Tools.TodoWriteInput, Tools.TodoWriteOutput>(),
  Agent: native<Tools.AgentInput, Tools.AgentOutput>(),
  AskUserQuestion: native<Tools.AskUserQuestionInput, Tools.AskUserQuestionOutput>(),
} as const satisfies ToolSet;
export const nameTool = toolNamer(claudeCodeTools);
