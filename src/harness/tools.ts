// Typed tool declarations for adapters. Types come from each agent's own
// packages (the Agent SDK's tool types, Codex's generated protocol), so the UI
// renders `tool-<name>` parts typed end to end, and nothing is restated.
import type { HARNESS_V1_BUILTIN_TOOLS, HarnessV1BuiltinToolName, HarnessV1BuiltinToolUseKind } from "@ai-sdk/harness";
import { type InferToolInput, jsonSchema, type ToolSet } from "ai";

/**
 * A tool only this agent has, keyed by its native name: its input and output types, as schemas that check nothing
 * (the agent runs it). Not declared a `Tool<I, O>`, whose output half is a conditional type no generic `O` resolves:
 * the harness's tools are checked as a `ToolSet` where they are listed, with their types known.
 */
export const native = <I, O = unknown>() => ({ inputSchema: jsonSchema<I>({}), outputSchema: jsonSchema<O>({}) });

/**
 * A tool the AI SDK names in common across harnesses (`bash`, `edit`, …), with
 * its native types. As `commonTool`, which types no output: the native input
 * must accept every standard input, or the call does not compile.
 */
export const common =
  <I, O = unknown>() =>
  <N extends HarnessV1BuiltinToolName>(
    commonName: N,
    nativeName: string,
    toolUseKind?: HarnessV1BuiltinToolUseKind,
    ..._accepts: InferToolInput<(typeof HARNESS_V1_BUILTIN_TOOLS)[N]> extends I ? [] : [error: "the native input must accept the standard input"]
  ) => ({ ...native<I, O>(), commonName, nativeName, toolUseKind });

/** Names a runtime's tool call as its harness declares it: the `builtinTools` key, or, for a tool it does not declare, the native name as a dynamic tool. */
export function toolNamer(tools: ToolSet) {
  const nativeName = (tool: object) => ("nativeName" in tool && typeof tool.nativeName === "string" ? tool.nativeName : undefined);
  const keys = new Map(Object.entries(tools).map(([key, tool]) => [nativeName(tool) ?? key, key]));
  return (nativeName: string) => {
    const toolName = keys.get(nativeName);
    return toolName ? { toolName, nativeName, dynamic: false } : { toolName: nativeName, nativeName, dynamic: true };
  };
}
