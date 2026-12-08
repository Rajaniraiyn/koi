// Koi's host tools in Claude Code: an in-process MCP server whose handlers hand each call to the host's open turn.
import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk/browser";
import { z } from "zod";
import type { AdapterTurn } from "./define";
import { hostToolBridge } from "./host-tool-bridge";
import type { HostToolSpec } from "../host/tools";

const serverName = "koi";
const prefix = `mcp__${serverName}__`;

/**
 * `spec`'s input as the zod object the server serves; none when its schema is no object zod can read. The object is
 * loose: the SDK's own `tool()` takes a raw shape and wraps it in a stripping `z.object`, which drops every key the
 * schema does not know before the host sees the call, so a wrong field would silently vanish. A loose object hands
 * them to the host, whose schema refuses them with an error that names the valid fields (`host/tools.ts`).
 */
function inputOf(spec: HostToolSpec) {
  const json = z.json().safeParse(spec.inputSchema ?? { type: "object" });
  if (!json.success || typeof json.data !== "object" || json.data === null || Array.isArray(json.data)) return undefined;
  try {
    const schema = z.fromJSONSchema(json.data);
    return schema instanceof z.ZodObject ? z.looseObject(schema.shape) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The result bridge for the host's tools: `server` serves a turn's specs to the CLI, a call goes to the turn open at
 * the time (`current`) as a `tool-call` the host runs, and waits for its `submit`, or for that turn to end.
 */
export function claudeHostTools(current: () => AdapterTurn | undefined) {
  /** The tools the CLI's server serves, by name. */
  let served = new Set<string>();
  const bridge = hostToolBridge(current);

  return {
    /** The server for `specs` (none without tools), whose tools are the ones served from now on. */
    server(specs: readonly HostToolSpec[]): Record<string, McpSdkServerConfigWithInstance> {
      const tools = specs.flatMap((spec) => {
        const inputSchema = inputOf(spec);
        return inputSchema ? [{ spec, inputSchema }] : [];
      });
      served = new Set(tools.map(({ spec }) => spec.name));
      if (!tools.length) return {};
      const server = createSdkMcpServer({ name: serverName });
      for (const { spec, inputSchema } of tools) {
        server.instance.registerTool(spec.name, { description: spec.description ?? "", inputSchema, annotations: spec.annotations }, (input) => bridge.call(spec.name, input));
      }
      return { [serverName]: server };
    },
    /** The served tools as the CLI names them, to pre-approve: "Don't ask" denies what is not, before the host is asked (the host's own approval path still runs). */
    allowed: () => [...served].map((name) => `${prefix}${name}`),
    /** Whether the CLI's server serves `spec`. */
    serves: (spec: HostToolSpec) => served.has(spec.name),
    /** Whether `nativeName` is a served tool as the CLI names it (`mcp__koi__<name>`). */
    owns: (nativeName: string) => nativeName.startsWith(prefix) && served.has(nativeName.slice(prefix.length)),
    /** The host's result for a call: it goes back to the CLI (once; none once its turn ended). */
    submit: bridge.submit,
  };
}
