// An ACP agent delegates through Koi's MCP endpoint: a fake agent that does what OpenCode does with an HTTP MCP server it
// is given (list its tools, call one), in both protocol versions. The endpoint is Koi's real loopback server.
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { createAcpHarness } from "./acp";
import { onAnotherMachine } from "./sandbox";
import { acpSandbox, profile, type Rpc, start, title } from "./acp-testing";
import type { HostToolSpec } from "../host/tools";
import type { Loopback, LoopbackRequest } from "../native/loopback";

const delegate: HostToolSpec = {
  name: "delegate_task", description: "Start one child agent.",
  inputSchema: { type: "object", properties: { task: { type: "string" } }, required: ["task"] },
  annotations: { title: "Delegate a child task", destructiveHint: true, openWorldHint: true },
};

/** The endpoint's listener without a socket: `post` is a client's request, answered by whatever serves the listener. */
function memoryListener() {
  let ids = 0;
  let stopped = false;
  let waiting: ((request: LoopbackRequest | null) => void) | undefined;
  const queued: LoopbackRequest[] = [];
  const answers = new Map<number, (answer: { status: number; body: string }) => void>();
  const listener: Loopback & { stopped(): boolean; post(headers: Record<string, string>, method: string, path: string, body: string): Promise<{ status: number; body: string }> } = {
    port: 4242,
    next: () => queued.length ? Promise.resolve(queued.shift() ?? null) : new Promise((resolve) => { waiting = resolve; }),
    respond(id, status, _type, body) { answers.get(id)?.({ status, body }); answers.delete(id); },
    dispose() { stopped = true; waiting?.(null); },
    stopped: () => stopped,
    post(headers, method, path, body) {
      if (stopped) return Promise.reject(new Error("Connection refused"));
      const id = ++ids;
      const request = { id, method, path, authorization: headers.Authorization ?? headers.authorization ?? null, body };
      const answered = new Promise<{ status: number; body: string }>((resolve) => answers.set(id, resolve));
      if (waiting) { const take = waiting; waiting = undefined; take(request); } else queued.push(request);
      return answered;
    },
  };
  return listener;
}

type Seen = { servers: Rpc["params"]; answers: { status: number; body: unknown }[]; permission?: Rpc; unauthorized: number[]; refused: number[]; url?: string };

/** An ACP agent that, on a prompt, uses the `koi` MCP server it was given the way a coding agent does. */
function fakeAgent(version: 1 | 2, listener: ReturnType<typeof memoryListener>, { http = true } = {}) {
  const seen: Seen = { servers: undefined, answers: [], unauthorized: [], refused: [] };
  let waiting: ((reply: Rpc) => void) | undefined;
  const fixture = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
    if (request.method === "initialize") {
      reply(version === 1 ? { protocolVersion: 1, agentInfo: title, agentCapabilities: { mcpCapabilities: { http, sse: !http } } }
        : { protocolVersion: 2, info: title, capabilities: { session: { mcp: http ? { http: {} } : {} } } });
    }
    if (request.method === "session/new") {
      seen.servers = request.params;
      reply({ sessionId: "native", configOptions: [] });
    }
    if (request.id === 44 && request.result) waiting?.(request);
    if (request.method !== "session/prompt") return;
    const promptId = request.id;
    if (version === 2) {
      update({ sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: "go" } });
      reply({ messageId: "user-1" });
      update({ sessionUpdate: "state_update", state: "running" });
    }
    void (async () => {
      const servers = Array.isArray(seen.servers?.mcpServers) ? seen.servers.mcpServers : [];
      const koi = servers.find((server): server is { url: string; headers: { name: string; value: string }[] } => typeof server === "object" && server !== null && "url" in server && "headers" in server);
      if (koi) {
        seen.url = koi.url;
        const post = (body: unknown, headers: Record<string, string>) => listener.post(headers, "POST", new URL(koi.url).pathname, JSON.stringify(body));
        const authorized = Object.fromEntries(koi.headers.map(({ name, value }) => [name, value]));
        const rpc = async (id: number, method: string, params?: unknown) => {
          const response = await post({ jsonrpc: "2.0", id, method, params }, authorized);
          seen.answers.push({ status: response.status, body: JSON.parse(response.body) });
        };
        seen.unauthorized.push((await post({ jsonrpc: "2.0", id: 0, method: "tools/list" }, {})).status, (await post({ jsonrpc: "2.0", id: 0, method: "tools/list" }, { authorization: "Bearer nope" })).status);
        seen.refused.push((await listener.post(authorized, "GET", "/mcp", "")).status, (await listener.post(authorized, "POST", "/elsewhere", "{}")).status);
        await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
        await post({ jsonrpc: "2.0", method: "notifications/initialized" }, authorized);
        await rpc(2, "tools/list");
        // What OpenCode shows for an MCP tool: the server's name before the tool's.
        update({ sessionUpdate: "tool_call", toolCallId: "agent-call-1", title: "koi_delegate_task", kind: "other", status: "pending", rawInput: { task: "review it" } });
        const answered = new Promise<Rpc>((resolve) => { waiting = resolve; });
        const toolCall = { toolCallId: "agent-call-1", title: "koi_delegate_task", kind: "other" };
        const options = [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }, { optionId: "reject", name: "Reject", kind: "reject_once" }];
        send({ id: 44, method: "session/request_permission", params: version === 1 ? { sessionId: "native", toolCall, options }
          : { sessionId: "native", title: "koi_delegate_task", subject: { type: "tool_call", toolCall }, options } });
        seen.permission = await answered;
        await rpc(3, "tools/call", { name: "delegate_task", arguments: { task: "review it" } });
        update({ sessionUpdate: "tool_call_update", toolCallId: "agent-call-1", status: "completed" });
      }
      update({ sessionUpdate: "agent_message_chunk", messageId: "agent-1", content: { type: "text", text: "done" } });
      if (version === 2) update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
      else send({ id: promptId, result: { stopReason: "end_turn" } });
    })();
  });
  return { ...fixture, seen };
}

/** Opens a session, sends one prompt with `tools`, answers the host's tool call as the host does, and returns what the stream showed. */
async function converse(version: 1 | 2, { http = true, tools = [delegate], text = "Review the change", remote = false }: { http?: boolean; tools?: HostToolSpec[]; text?: string; remote?: boolean } = {}) {
  const listener = memoryListener();
  const agent = fakeAgent(version, listener, { http });
  const harness = createAcpHarness({ ...profile, protocol: version, listen: () => listener });
  const session = await harness.doStart(start(remote ? onAnotherMachine(agent.sandbox) : agent.sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const prompt = (text: string) => session.doPromptTurn({ prompt: { role: "user", content: [{ type: "text", text }] }, instructions: "Delegate with `delegate_task`.", tools, skills: [], emit: (part) => parts.push(part) });
  const control = await prompt(text);
  let submitted = false;
  const answerHostCalls = setInterval(() => {
    const call = parts.find((part) => part.type === "tool-call" && part.toolName === "delegate_task");
    if (call?.type !== "tool-call" || submitted) return;
    submitted = true;
    void control.submitToolResult({ toolCallId: call.toolCallId, output: { taskId: "task-1" }, isError: false, toolResult: { type: "tool-result", toolCallId: call.toolCallId, toolName: call.toolName, output: { type: "text", value: "{\"taskId\":\"task-1\"}" } } });
  }, 2);
  try {
    await control.done;
  } finally {
    clearInterval(answerHostCalls);
  }
  return { agent, session, parts, prompt, control, listener };
}

const firstPrompt = (requests: Rpc[]) => {
  const content = requests.find(({ method }) => method === "session/prompt")?.params?.prompt;
  return Array.isArray(content) && typeof content[0]?.text === "string" ? content[0].text : "";
};

for (const version of [1, 2] as const) {
  test(`ACP v${version}: an agent delegates through Koi's loopback MCP server, and the host runs the call`, async () => {
    const { agent, session, parts } = await converse(version);
    // The agent is handed one HTTP server, on this machine's loopback, with the session's bearer token.
    const servers = agent.seen.servers?.mcpServers;
    const [server] = Array.isArray(servers) ? servers : [];
    expect(servers).toHaveLength(1);
    expect(server).toMatchObject({ type: "http", name: "koi", url: "http://127.0.0.1:4242/mcp", headers: [{ name: "Authorization" }] });
    expect(/^Bearer [0-9a-f]{64}$/.test(String(server?.headers?.[0]?.value))).toBe(true);
    // The protocol: initialize, its tool list with the tool's annotations, then the call's result is the host's.
    expect(agent.seen.answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(agent.seen.answers[0].body).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18", serverInfo: { name: "koi" }, capabilities: { tools: {} } } });
    expect(agent.seen.answers[1].body).toMatchObject({ id: 2, result: { tools: [{ name: "delegate_task", title: "Delegate a child task", description: "Start one child agent.", annotations: { destructiveHint: true, openWorldHint: true } }] } });
    expect(agent.seen.answers[2].body).toMatchObject({ id: 3, result: { isError: false, content: [{ type: "text", text: "{\"taskId\":\"task-1\"}" }] } });
    // The host's own tool part shows the call; the agent's own part for it is not shown a second time.
    expect(parts.filter((part) => part.type === "tool-call").map((part) => part.type === "tool-call" ? [part.toolName, part.providerExecuted] : [])).toEqual([["delegate_task", false]]);
    // Koi's tools need no approval of the agent's own: its permission request for them was allowed at once.
    expect(parts.some((part) => part.type === "tool-approval-request")).toBe(false);
    expect(agent.seen.permission?.result).toEqual({ outcome: { outcome: "selected", optionId: "allow-once" } });
    // The tools are served, so they are not reported as unsupported.
    expect(parts.find((part) => part.type === "stream-start")).toMatchObject({ warnings: [] });
    // ACP has no system prompt channel an agent must take: the instructions ride on the first prompt.
    expect(firstPrompt(agent.requests)).toBe("<koi_instructions>\nDelegate with `delegate_task`.\n\nA client may list these tools with the server's name before theirs (`koi_delegate_task` for `delegate_task`): the names above still mean them.\n</koi_instructions>\n\n<user_request>\nReview the change\n</user_request>");
    await session.doDestroy();
  });

  test(`ACP v${version}: the endpoint answers only the session's token and path, and closes with the session`, async () => {
    const { agent, session, listener } = await converse(version);
    // The fake agent asked with no token and with a wrong one first: both are refused. With the right one, a GET (no stream) and another path are too.
    expect(agent.seen.unauthorized).toEqual([401, 401]);
    expect(agent.seen.refused).toEqual([405, 404]);
    expect(listener.stopped()).toBe(false);
    await session.doDestroy();
    expect(listener.stopped()).toBe(true);
    await expect(listener.post({}, "GET", "/mcp", "")).rejects.toThrow();
  });

  test(`ACP v${version}: a session with no tools, or an agent with no HTTP MCP server, gets no endpoint, and says why`, async () => {
    const none = await converse(version, { tools: [] });
    expect(none.agent.seen.servers?.mcpServers).toEqual([]);
    expect(firstPrompt(none.agent.requests)).toBe("Review the change");
    await none.session.doDestroy();

    const sse = await converse(version, { http: false });
    expect(sse.agent.seen.servers?.mcpServers).toEqual([]);
    expect(firstPrompt(sse.agent.requests)).toBe("Review the change");
    const start = sse.parts.find((part) => part.type === "stream-start");
    const messages = start?.type === "stream-start" ? (start.warnings ?? []).flatMap((warning) => warning.type === "other" ? [warning.message] : []) : [];
    expect(messages.some((message) => message.includes("takes no HTTP MCP server"))).toBe(true);
    await sse.session.doDestroy();

    // An agent on another machine cannot reach this machine's loopback.
    const remote = await converse(version, { remote: true });
    expect(remote.agent.seen.servers?.mcpServers).toEqual([]);
    expect(remote.parts.some((part) => part.type === "stream-start" && (part.warnings ?? []).some((warning) => warning.type === "other" && warning.message.includes("another machine")))).toBe(true);
    await remote.session.doDestroy();
  });
}

test("ACP: a native slash command stays the start of the prompt, with no instructions before it", async () => {
  const { agent, session } = await converse(1, { text: "/compact" });
  expect(firstPrompt(agent.requests)).toBe("/compact");
  await session.doDestroy();
});
