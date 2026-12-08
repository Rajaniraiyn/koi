import type { HarnessV1ToolSpec } from "@ai-sdk/harness";
import { asSchema, type FlexibleSchema, isExecutableTool, safeValidateTypes } from "@ai-sdk/provider-utils";
import { tool, type ToolSet } from "ai";
import { z } from "zod";

/** The host tools of a session in `workspace`, with `more` (the delegation tools). */
export function sessionTools(workspace: string, more: ToolSet = {}): ToolSet {
  return {
    ...more,
    koi_workspace_info: tool({
      description: "Return the workspace attached to this Koi session.",
      inputSchema: z.strictObject({}),
      outputSchema: z.object({ workspace: z.string() }),
      execute: async () => ({ workspace }),
    }),
  };
}

/** MCP's tool annotations (`ToolAnnotations` of the MCP spec): a title and behavior hints a client may show or act on. */
export type ToolAnnotations = { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
/** A tool as an adapter offers it: the harness's spec plus its annotations, which each adapter passes on where its protocol has a place for them. */
export type HostToolSpec = HarnessV1ToolSpec & { annotations?: ToolAnnotations };

const annotationsSchema = z.object({ readOnlyHint: z.boolean(), destructiveHint: z.boolean(), idempotentHint: z.boolean(), openWorldHint: z.boolean() }).partial();

/** A tool's annotations: its title and the hints under `providerOptions.mcp` (how `tool()` carries them). */
export function annotate(title: string, hints: Omit<ToolAnnotations, "title">) {
  return { title, providerOptions: { mcp: hints } };
}

function annotationsOf({ title, providerOptions }: { title?: string; providerOptions?: unknown }): ToolAnnotations | undefined {
  const hints = z.object({ mcp: annotationsSchema }).safeParse(providerOptions);
  return title || hints.success ? { ...(title ? { title } : {}), ...(hints.success ? hints.data.mcp : {}) } : undefined;
}

export async function toolSpecs(tools: ToolSet): Promise<HostToolSpec[]> {
  return Promise.all(Object.entries(tools).flatMap(([name, definition]) => isExecutableTool(definition) && !definition.contextSchema
    ? [Promise.resolve(asSchema(definition.inputSchema).jsonSchema).then((inputSchema) => ({
        name, description: typeof definition.description === "string" ? definition.description : undefined, inputSchema, annotations: annotationsOf(definition),
      }))]
    : []));
}

export const toolDisplayValue = (value: unknown) => z.json().parse(value) ?? "null";

export async function toolValue(value: unknown, schema: Parameters<typeof safeValidateTypes>[0]["schema"]) {
  const result = await safeValidateTypes({ value, schema });
  if (!result.success) throw result.error;
  return result.value;
}

const issuesSchema = z.object({ issues: z.array(z.object({ code: z.string(), path: z.array(z.union([z.string(), z.number(), z.symbol()])), message: z.string(), keys: z.array(z.string()).optional() })) });
const objectSchema = z.looseObject({ properties: z.record(z.string(), z.unknown()).optional() });

/** The input fields a JSON Schema object takes below `path`, as dotted names; an object field is listed by its own fields. */
function fieldsOf(schema: unknown, path: readonly (string | number | symbol)[]): string[] {
  const here = objectSchema.safeParse(schema);
  if (!here.success) return [];
  const [head, ...rest] = path;
  if (head !== undefined) return fieldsOf(here.data.properties?.[String(head)], rest).map((name) => `${String(head)}.${name}`);
  return Object.entries(here.data.properties ?? {}).flatMap(([name, field]) => {
    const nested = fieldsOf(field, []);
    return nested.length ? nested.map((inner) => `${name}.${inner}`) : [name];
  });
}

/**
 * The refusal of an input the tool's schema rejects, the way every harness reads it: what is wrong and, after `Next:`, the
 * fields that are valid, so a model that sent a wrong or unknown field is never left to guess (or served with the field
 * dropped). One text for every adapter, because the host validates every call.
 */
function invalidInput(name: string, error: unknown, jsonSchema: unknown) {
  const issues = issuesSchema.safeParse(error instanceof Error ? error.cause : undefined);
  if (!issues.success || !issues.data.issues.length) return undefined;
  const found = issues.data.issues.map(({ code, path, message, keys }) => {
    const where = path.map(String).join(".");
    if (code === "unrecognized_keys" && keys) return `unknown field${keys.length > 1 ? "s" : ""} ${keys.map((key) => `\`${[...path.map(String), key].join(".")}\``).join(", ")}`;
    return `${where ? `\`${where}\`: ` : ""}${message}`;
  });
  const first = issues.data.issues[0];
  const valid = fieldsOf(jsonSchema, first.code === "unrecognized_keys" ? first.path : []);
  return `invalid_request: ${name} input is invalid (${found.join("; ")}). Next: call ${name} again with only ${valid.length ? `these fields: ${valid.map((field) => `\`${field}\``).join(", ")}` : "the fields its schema lists"}; do not repeat the call unchanged.`;
}

/** A tool call's input against the tool's schema: the value, or an error whose text says which fields are valid (`invalidInput`). */
export async function toolInput(name: string, value: unknown, schema: FlexibleSchema<unknown>) {
  const flexible = asSchema(schema);
  const result = await safeValidateTypes({ value, schema: flexible });
  if (result.success) return result.value;
  const text = invalidInput(name, result.error, await flexible.jsonSchema);
  throw text ? new Error(text) : result.error;
}
