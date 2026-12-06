import type { HARNESS_V1_BUILTIN_TOOLS, HarnessV1BuiltinToolName, HarnessV1BuiltinToolUseKind } from "@ai-sdk/harness";
import { type InferToolInput, jsonSchema, type ToolSet } from "ai";

/**
 * A tool only this agent has: its input and output types, as schemas that check nothing (the agent runs it).
 * Not typed `Tool<I, O>`, whose conditional output type no generic `O` resolves; callers check it as a `ToolSet`.
 */
export const native = <I, O = unknown>() => ({ inputSchema: jsonSchema<I>({}), outputSchema: jsonSchema<O>({}) });

/** A tool the AI SDK names across harnesses (`bash`, `edit`, …), with native types; the native input must accept the standard input. */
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
