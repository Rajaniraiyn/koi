import type { HarnessV1ToolSpec } from "@ai-sdk/harness";
import { asSchema, isExecutableTool, safeValidateTypes } from "@ai-sdk/provider-utils";
import { tool, type ToolSet } from "ai";
import { z } from "zod";

export function sessionTools(workspace: string): ToolSet {
  return {
    koi_workspace_info: tool({
      description: "Return the workspace attached to this Koi session.",
      inputSchema: z.strictObject({}),
      outputSchema: z.object({ workspace: z.string() }),
      execute: async () => ({ workspace }),
    }),
  };
}

export async function toolSpecs(tools: ToolSet): Promise<HarnessV1ToolSpec[]> {
  return Promise.all(Object.entries(tools).flatMap(([name, definition]) => isExecutableTool(definition) && !definition.contextSchema
    ? [Promise.resolve(asSchema(definition.inputSchema).jsonSchema).then((inputSchema) => ({
        name, description: typeof definition.description === "string" ? definition.description : undefined, inputSchema,
      }))]
    : []));
}

export const toolDisplayValue = (value: unknown) => z.json().parse(value) ?? "null";

export async function toolValue(value: unknown, schema: Parameters<typeof safeValidateTypes>[0]["schema"]) {
  const result = await safeValidateTypes({ value, schema });
  if (!result.success) throw result.error;
  return result.value;
}
