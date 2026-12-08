// Koi's host tools for an ACP agent: ACP has no host-tool channel, so the tools are an MCP server the agent is told
// of in `session/new` / `session/resume` (`mcpServers`). The server is Koi's own: HTTP on this machine's loopback
// (`LoopbackServer`: 127.0.0.1, a free port), one per session, open to whoever holds the session's random bearer
// token, and closed with the session. A call is handed to the open turn like Claude Code's (`host-tool-bridge.ts`),
// so the host runs it, its approval path and result format are the ones every harness has, and one handler answers all.
//
// One transport, chosen by what the agent says it takes (its `initialize` response): HTTP. OpenCode 2.4.6 answers
// `mcpCapabilities: { http: true, sse: false }`, and the ACP v2 schema drops SSE, so HTTP is the one remote transport
// that has a future. An agent with no HTTP is refused, below.
import type { HarnessV1CallWarning } from "@ai-sdk/harness";
import { z } from "zod";
import type { AdapterTurn } from "./define";
import { type CallResult, hostToolBridge } from "./host-tool-bridge";
import type { HostToolSpec } from "../host/tools";
import { type Loopback as Listener, loopbackServer } from "../native/loopback";

/** The name the agent knows the server by. Agents that prefix a tool with its server's name (OpenCode: `koi_delegate_task`) show `koi_`. */
export const serverName = "koi";

/** The MCP server as `session/new` takes it: HTTP with the session's token. */
export type AcpMcpServer = { type: "http"; name: string; url: string; headers: { name: string; value: string }[] };

/** The protocol revisions this server answers, newest first: the client's own when it is one of them, else the newest. */
const protocolVersions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const requestSchema = z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.string(), z.unknown()).optional() });
const callSchema = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() });

/** Compares without stopping at the first difference. */
function same(a: string, b: string) {
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index++) difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  return difference === 0;
}

const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const json = (value: unknown) => z.json().parse(value);

export function acpHostTools(current: () => AdapterTurn | undefined, listen: () => Listener = loopbackServer) {
  const bridge = hostToolBridge(current);
  /** The tools the endpoint serves, by name: the latest turn's. */
  let served = new Map<string, HostToolSpec>();
  let endpoint: { listener: Listener; server: AcpMcpServer; token: string } | undefined;
  let closed = false;

  function reply(listener: Listener, id: number, status: number, body = "", contentType = "application/json") {
    try {
      listener.respond(id, status, contentType, body);
    } catch {
      // The connection went away before the answer.
    }
  }

  const rpcResult = (id: string | number, result: unknown) => JSON.stringify({ jsonrpc: "2.0", id, result: json(result) });
  const rpcError = (id: string | number | null, code: number, message: string) => JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });

  /** The tools as `tools/list` gives them, with their annotations (title and hints) as MCP carries them. */
  const toolList = () => [...served.values()].map(({ name, description, inputSchema, annotations }) => ({
    name, ...(annotations?.title ? { title: annotations.title } : {}), description: description ?? "", inputSchema: inputSchema ?? { type: "object" }, ...(annotations ? { annotations } : {}),
  }));

  /** One request's answer: [status, body]. */
  async function answer(body: string): Promise<[number, string]> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return [400, rpcError(null, -32700, "Parse error")];
    }
    const request = requestSchema.safeParse(parsed);
    // Batches went out of MCP in 2025-06-18: one message per request.
    if (!request.success) return [400, rpcError(null, -32600, "Invalid request: send one JSON-RPC message per POST")];
    const { id, method, params } = request.data;
    if (id === undefined) return [202, ""];
    switch (method) {
      case "initialize": {
        const wanted = z.string().safeParse(params?.protocolVersion);
        const protocolVersion = wanted.success && protocolVersions.includes(wanted.data) ? wanted.data : protocolVersions[0];
        return [200, rpcResult(id, { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: serverName, version: "0.1.0" } })];
      }
      case "ping": return [200, rpcResult(id, {})];
      case "tools/list": return [200, rpcResult(id, { tools: toolList() })];
      case "tools/call": {
        const call = callSchema.safeParse(params);
        if (!call.success || !served.has(call.data.name)) return [200, rpcError(id, -32602, `Unknown tool: ${call.success ? call.data.name : "(no name)"}`)];
        const result: CallResult = await bridge.call(call.data.name, call.data.arguments ?? {});
        return [200, rpcResult(id, result)];
      }
      default: return [200, rpcError(id, -32601, `Method not found: ${method}`)];
    }
  }

  async function serve({ listener, token }: NonNullable<typeof endpoint>) {
    for (let request = await listener.next(); request; request = await listener.next()) {
      const { id, method, path, authorization, body } = request;
      if (!authorization || !same(authorization, `Bearer ${token}`)) {
        reply(listener, id, 401);
        continue;
      }
      if (path.split("?")[0] !== "/mcp") reply(listener, id, 404);
      // The server pushes nothing: no stream to open (GET) and no session to end (DELETE).
      else if (method !== "POST") reply(listener, id, 405);
      else void answer(body).then(([status, text]) => reply(listener, id, status, text), (error: unknown) => reply(listener, id, 200, rpcError(null, -32603, error instanceof Error ? error.message : "Internal error")));
    }
  }

  /** The title as an agent names one of the served tools: the tool's name, with the server's before it when the agent adds that. */
  const owned = (title?: string | null) => {
    const match = title && /^(?:mcp__koi__|koi[_.:/-])?(.+)$/.exec(title);
    return Boolean(match && served.has(match[1]));
  };

  return {
    /**
     * The MCP server to hand `session/new` for `specs`: none when there is nothing to serve, or the agent takes no HTTP
     * MCP server (`http`), which is the one transport Koi serves, or runs on another machine (`remote`); then `note` says why the tools are not there.
     */
    serve(specs: readonly HostToolSpec[], http: boolean, remote = false): { servers: AcpMcpServer[]; note?: HarnessV1CallWarning } {
      served = new Map(specs.map((spec) => [spec.name, spec]));
      if (!specs.length || closed) return { servers: [] };
      // TODO(t3-parity): T3 reaches stdio-only ACP agents through its own CLI as a stdio MCP bridge — Koi ships no such executable (the app is one binary with no CLI entry, and a script needs a runtime that may not be on the machine), and serves HTTP only, so an agent without `mcpCapabilities.http` gets no delegation tools and says why — reconsider when Koi ships a command-line entry or such agents matter.
      if (!http) return { servers: [], note: { type: "other", message: "This ACP agent takes no HTTP MCP server, which is how Koi offers its tools: it has no delegation tools in this session." } };
      // TODO(t3-parity): Koi's endpoint is this machine's loopback, which an agent running over SSH cannot reach, so such an agent gets none — reconsider with a reverse tunnel on the ssh link.
      if (remote) return { servers: [], note: { type: "other", message: "This ACP agent runs on another machine, which cannot reach Koi's tool endpoint on this one: it has no delegation tools in this session." } };
      try {
        endpoint ??= (() => {
          const listener = listen();
          const token = newToken();
          const made = { listener, token, server: { type: "http" as const, name: serverName, url: `http://127.0.0.1:${listener.port}/mcp`, headers: [{ name: "Authorization", value: `Bearer ${token}` }] } };
          void serve(made).catch(() => {});
          return made;
        })();
      } catch (error) {
        return { servers: [], note: { type: "other", message: `Koi could not open its tool endpoint (${error instanceof Error ? error.message : "unknown error"}): this ACP session has no delegation tools.` } };
      }
      return { servers: [endpoint.server] };
    },
    /** The tools served now, as `serve` last took them. */
    update(specs: readonly HostToolSpec[]) {
      if (endpoint) served = new Map(specs.map((spec) => [spec.name, spec]));
    },
    /** The endpoint is up: the agent was told of it. */
    get active() { return endpoint !== undefined; },
    /** Whether the endpoint serves `spec`. */
    serves: (spec: HostToolSpec) => endpoint !== undefined && served.has(spec.name),
    /** Whether an ACP tool call titled `title` is one of the served tools. */
    owns: owned,
    /** The host's result for a call. */
    submit: bridge.submit,
    /** The session ended: the endpoint stops listening and hangs up. */
    close() {
      closed = true;
      endpoint?.listener.dispose();
      endpoint = undefined;
    },
  };
}
