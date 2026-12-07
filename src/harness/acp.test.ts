import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { createAcpHarness } from "./acp";
import type { SandboxSession, WritableProcess } from "./sandbox";

type Rpc = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };
type Peer = (message: Rpc, send: (message: Rpc) => void) => void;

function acpSandbox(peer: Peer) {
  const requests: Rpc[] = [];
  let spawned = 0;
  let closed = 0;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const spawn = async (): Promise<WritableProcess> => {
    spawned++;
    let output!: ReadableStreamDefaultController<Uint8Array>;
    let resolveExit!: (status: { exitCode: number }) => void;
    const exit = new Promise<{ exitCode: number }>((resolve) => { resolveExit = resolve; });
    const stdout = new ReadableStream<Uint8Array>({ start: (controller) => { output = controller; } });
    const send = (message: Rpc) => output.enqueue(encoder.encode(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n"));
    let buffer = "";
    return {
      stdout,
      stderr: new ReadableStream<Uint8Array>({ start: (controller) => controller.close() }),
      stdin: new WritableStream<Uint8Array>({ write(bytes) {
        buffer += decoder.decode(bytes, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const message: Rpc = JSON.parse(line);
          requests.push(message);
          peer(message, send);
        }
      } }),
      wait: () => exit,
      kill: async () => { closed++; resolveExit({ exitCode: 0 }); try { output.close(); } catch {} },
    };
  };
  return { sandbox: { spawn } as unknown as SandboxSession, requests, spawned: () => spawned, closed: () => closed };
}

const profile = { id: "fixture", command: ["fixture", "acp"] as const, install: "Install the fixture." };
const start = (sandboxSession: SandboxSession) => ({ sandboxSession, sessionId: "koi", sessionWorkDir: "/work" });
const title = { name: "fixture", version: "1.2" };

test("ACP v1 negotiation and native session settings use the provider's IDs", async () => {
  let tone = "standard";
  let permissionReply: Rpc | undefined;
  const mode = () => ({ id: "depth", name: "Thinking depth", type: "select", category: "thought_level", currentValue: tone,
    options: [{ name: "Modes", group: "quality", options: [{ value: "standard", name: "Standard" }, { value: "deep", name: "Deep" }] }] });
  const { sandbox, requests, spawned } = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
    if (request.method === "initialize") reply({ protocolVersion: 1, agentInfo: title });
    if (request.method === "session/new") reply({ sessionId: "native", configOptions: [mode()],
      models: { currentModelId: "native-a", availableModels: [{ modelId: "native-a", name: "A" }, { modelId: "native-b", name: "B" }] } });
    if (request.method === "session/set_model") reply({});
    if (request.method === "session/set_config_option") { tone = String(request.params?.value); reply({ configOptions: [mode()] }); }
    if (request.method === "session/prompt") {
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working" } });
      send({ id: 33, method: "session/request_permission", params: { sessionId: "native", toolCall: { toolCallId: "read-1", title: "Read notes", kind: "read" },
        options: [{ optionId: "native-allow", name: "Allow once", kind: "allow_once" }] } });
    }
    if (request.id === 33 && request.result) {
      permissionReply = request;
      update({ sessionUpdate: "tool_call_update", toolCallId: "read-1", status: "completed", rawOutput: { text: "notes" } });
      replyToPrompt(send);
    }
  });
  function replyToPrompt(send: (message: Rpc) => void) {
    send({ id: requests.findLast(({ method }) => method === "session/prompt")?.id, result: { stopReason: "end_turn" } });
  }
  const harness = createAcpHarness(profile);
  expect((await harness.models(sandbox, "/work")).map(({ id }) => id)).toEqual(["native-a", "native-b"]);
  const defaults = await harness.discoverOptions?.(sandbox, "/work");
  expect(defaults?.[0]).toMatchObject({ id: "depth", kind: "choice", value: "standard", choices: [{ id: "standard", group: "Modes" }, { id: "deep", group: "Modes" }] });
  const session = await harness.doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ prompt: { role: "user", content: [
    { type: "text", text: "Read the notes" },
    { type: "file", data: new URL("file:///work/notes.pdf"), filename: "notes.pdf", mediaType: "application/pdf" },
  ] }, model: "native-b", options: { depth: "deep" }, tools: [], skills: [], emit: (part) => parts.push(part) });
  while (!parts.some((part) => part.type === "tool-approval-request")) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(requests.findLast(({ method }) => method === "session/prompt")?.params?.prompt).toEqual([
    { type: "text", text: "Read the notes" },
    { type: "resource_link", uri: "file:///work/notes.pdf", name: "notes.pdf", mimeType: "application/pdf" },
  ]);
  const approval = parts.find((part) => part.type === "tool-approval-request")!;
  await control.submitToolApproval({ approvalId: approval.approvalId, approved: true });
  await control.done;
  expect(requests.find(({ method }) => method === "session/set_model")?.params?.modelId).toBe("native-b");
  expect(requests.find(({ method }) => method === "session/set_config_option")?.params).toMatchObject({ configId: "depth", value: "deep" });
  expect(permissionReply?.result).toEqual({ outcome: { outcome: "selected", optionId: "native-allow" } });
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(spawned()).toBeGreaterThan(2);
  await session.doDestroy();
});

test("ACP v2 uses typed configuration and waits for the accepted message's idle boundary", async () => {
  const { sandbox, requests } = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
    if (request.method === "initialize") reply({ protocolVersion: 2, info: title, capabilities: { session: {} } });
    const toggle = (currentValue: boolean) => ({ configId: "review", name: "Review changes", category: "review", type: "boolean", currentValue });
    if (request.method === "session/new") reply({ sessionId: "native", configOptions: [toggle(false)] });
    if (request.method === "session/set_config_option") reply({ configOptions: [toggle(true)] });
    if (request.method === "_fixture/tune") reply({ tuned: true });
    if (request.method === "session/prompt") {
      update({ sessionUpdate: "state_update", state: "idle" });
      update({ sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: "Review" } });
      reply({ messageId: "user-1" });
      update({ sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
      update({ sessionUpdate: "state_update", state: "running" });
      update({ sessionUpdate: "agent_message_chunk", messageId: "agent-1", content: { type: "text", text: "Reviewed" } });
      update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    }
  });
  const harness = createAcpHarness({
    ...profile, protocol: 2,
    options: [{ id: "tuning", label: "Tuning", kind: "json" }],
    async configure(session, options) {
      const tuning = options.options?.tuning;
      if (tuning !== undefined) await session.setCustomOption?.("provider-tuning", "_fixture_tuning", tuning);
      await session.extension("_fixture/tune", { depth: 3 });
    },
  });
  const session = await harness.doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ prompt: { role: "user", content: [
    { type: "text", text: "Review" },
    { type: "file", data: new URL("file:///work/notes.txt"), filename: "notes.txt", mediaType: "text/plain" },
  ] }, options: { review: true, tuning: { profile: { stages: ["plan", "review"] } } }, tools: [], skills: [], emit: (part) => parts.push(part) });
  await control.done;
  expect(requests.find(({ method }) => method === "session/prompt")?.params?.prompt).toEqual([
    { type: "text", text: "Review" },
    { type: "resource_link", uri: "file:///work/notes.txt", name: "notes.txt", mimeType: "text/plain" },
  ]);
  expect(requests.find(({ method }) => method === "session/set_config_option")?.params).toMatchObject({ type: "boolean", configId: "review", value: true });
  expect(requests.find(({ method, params }) => method === "session/set_config_option" && params?.configId === "provider-tuning")?.params).toMatchObject({
    type: "_fixture_tuning", value: { profile: { stages: ["plan", "review"] } },
  });
  expect(requests.find(({ method }) => method === "_fixture/tune")?.params).toEqual({ depth: 3 });
  expect(parts.find((part) => part.type === "text-delta")).toMatchObject({ delta: "Reviewed" });
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  await session.doDestroy();
});
