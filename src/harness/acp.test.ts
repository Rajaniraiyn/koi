import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { createAcpHarness } from "./acp";
import { isQuestionEvent } from "./define";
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
    if (request.method === "initialize") reply({ protocolVersion: 1, agentInfo: title, agentCapabilities: { promptCapabilities: { image: true, audio: true } } });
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
  const models = await harness.models(sandbox, "/work");
  expect(requests.find(({ method, params }) => method === "initialize" && params?.protocolVersion === 1)?.params?.clientCapabilities)
    .toMatchObject({ session: { configOptions: { boolean: {} } } });
  expect(models.map(({ id }) => id)).toEqual(["native-a", "native-b"]);
  expect(models[0]).toMatchObject({ inputModalities: ["text", "image", "audio"], inputModalityScope: "session" });
  const defaults = await harness.discoverOptions?.(sandbox, "/work");
  expect(defaults?.[0]).toMatchObject({ id: "depth", kind: "choice", value: "standard", choices: [{ id: "standard", group: "Modes" }, { id: "deep", group: "Modes" }] });
  const session = await harness.doStart(start(sandbox));
  const optionModels: (string | undefined)[] = [];
  session.observeOptions?.((_, model) => optionModels.push(model));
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
  expect(approval.providerMetadata?.koi?.approval).toEqual({ decisions: ["allow", "deny"], cancel: true });
  await control.submitToolApproval({ approvalId: approval.approvalId, approved: true });
  await control.done;
  expect(requests.find(({ method }) => method === "session/set_model")?.params?.modelId).toBe("native-b");
  expect(requests.find(({ method }) => method === "session/set_config_option")?.params).toMatchObject({ configId: "depth", value: "deep" });
  expect(optionModels[0]).toBe("native-a");
  expect(optionModels.at(-1)).toBe("native-b");
  expect(permissionReply?.result).toEqual({ outcome: { outcome: "selected", optionId: "native-allow" } });
  expect(parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  expect(spawned()).toBeGreaterThan(2);
  await session.doDestroy();
});

test("ACP v2 uses typed configuration and waits for the accepted message's idle boundary", async () => {
  const { sandbox, requests } = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
    if (request.method === "initialize") reply({ protocolVersion: 2, info: title, capabilities: { session: { prompt: { image: {} } } } });
    const toggle = (currentValue: boolean) => ({ configId: "review", name: "Review changes", category: "review", type: "boolean", currentValue });
    const model = { configId: "model", name: "Model", category: "model", type: "select", currentValue: "native", options: [{ value: "native", name: "Native" }] };
    if (request.method === "session/new") reply({ sessionId: "native", configOptions: [model, toggle(false)] });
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
  expect((await harness.models(sandbox, "/work"))[0]).toMatchObject({ id: "native", inputModalities: ["text", "image"], inputModalityScope: "session" });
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

for (const version of [1, 2] as const) {
  test(`ACP v${version} discovers the selected model's controls without sending a prompt`, async () => {
    const base = "model-cloud/quick";
    const reasoning = "model-cloud/reasoning";
    const config = (id: string, option: object) => ({ [version === 1 ? "id" : "configId"]: id, ...option });
    const group = (id: string, name: string, options: { value: string; name: string }[]) =>
      ({ [version === 1 ? "group" : "groupId"]: id, name, options });
    const options = (selected: string) => [
      config("model", { name: "Model", type: "select", category: "model", currentValue: selected, options: [
        group("model-cloud", "Model Cloud", [
          { value: base, name: "Model Cloud / Quick" }, { value: reasoning, name: "Model Cloud / Reasoning" },
        ]),
        group("offline", "Offline", [{ value: "local", name: "Offline / Local" }]),
      ] }),
      config("mode", { name: "Mode", type: "select", category: "mode", currentValue: "build", options: [{ value: "build", name: "Build" }, { value: "plan", name: "Plan" }] }),
      ...(selected === reasoning ? [config("effort", {
        name: "Effort", type: "select", category: "thought_level", currentValue: "inherit",
        options: [{ value: "basic", name: "Basic" }, { value: "detail", name: "Detailed" }, { value: "inherit", name: "Agent default" }],
      })] : []),
    ];
    const { sandbox, requests } = acpSandbox((request, send) => {
      const reply = (result: unknown) => send({ id: request.id, result });
      if (request.method === "initialize") reply(version === 1
        ? { protocolVersion: 1, agentInfo: title, agentCapabilities: { sessionCapabilities: { delete: {} } } }
        : { protocolVersion: 2, info: title, capabilities: { session: { delete: {} } } });
      if (request.method === "session/new") reply({ sessionId: "probe", configOptions: options(base) });
      if (request.method === "session/set_config_option") reply({ configOptions: options(String(request.params?.value)) });
      if (request.method === "session/delete") reply({});
    });
    const harness = createAcpHarness({ ...profile, protocol: version });
    const models = await harness.models(sandbox, "/work");
    expect(models).toMatchObject([
      { id: base, label: "Quick", group: "Model Cloud", isDefault: true },
      { id: reasoning, label: "Reasoning", group: "Model Cloud", isDefault: false },
      { id: "local", label: "Local", group: "Offline" },
    ]);
    const initial = await harness.discoverOptions?.(sandbox, "/work");
    expect(initial).toMatchObject([{ id: "mode", category: "mode", value: "build" }]);
    expect(await harness.discoverOptions?.(sandbox, "/work", base)).toEqual(initial);
    const discovered = await harness.discoverOptions?.(sandbox, "/work", reasoning);
    expect(discovered).toMatchObject([
      { id: "mode", category: "mode", value: "build" },
      { id: "effort", category: "thought_level", value: "inherit", choices: [{ id: "basic" }, { id: "detail" }, { id: "inherit" }] },
    ]);
    expect(await harness.discoverOptions?.(sandbox, "/work", reasoning)).toEqual(discovered);
    const selections = requests.filter(({ method }) => method === "session/set_config_option");
    expect(selections).toHaveLength(1);
    expect(selections[0].params).toMatchObject(version === 1
      ? { configId: "model", value: reasoning }
      : { configId: "model", type: "id", value: reasoning });
    expect(requests.filter(({ method }) => method === "session/delete")).toHaveLength(2);
    expect(requests.some(({ method }) => method === "session/prompt")).toBe(false);
  });
}

/** A session with one prompted turn done (so the agent's connection is open), and an observer of what it says unprompted. */
async function observed(version: 1 | 2, options: { quietMs?: number; replay?: object[]; onPrompt?: (send: (message: Rpc) => void, id?: number) => void; resume?: boolean } = {}) {
  let push = (_update: object) => {};
  const { sandbox, requests } = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
    push = update;
    if (request.method === "initialize") reply(version === 1 ? { protocolVersion: 1, agentInfo: title } : { protocolVersion: 2, info: title });
    if (request.method === "session/new") reply({ sessionId: "native" });
    if (request.method === "session/load" || request.method === "session/resume") {
      options.replay?.forEach(update);
      reply({});
    }
    if (request.method === "session/prompt") {
      if (options.onPrompt) options.onPrompt(send, request.id);
      else if (version === 1) reply({ stopReason: "end_turn" });
      else {
        update({ sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: "Hi" } });
        reply({ messageId: "user-1" });
        update({ sessionUpdate: "state_update", state: "running" });
        update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
      }
    }
  });
  const harness = createAcpHarness({ ...profile, protocol: version, quietMs: options.quietMs });
  const session = await harness.doStart({
    ...start(sandbox),
    resumeFrom: options.resume ? { type: "resume-session", harnessId: "fixture", specificationVersion: "harness-v1", data: { sessionId: "native" } } : undefined,
  });
  type Seen = { parts: HarnessV1StreamPart[]; aborted: AbortController; done: PromiseLike<void>; driven: boolean };
  const turns: Seen[] = [];
  const observe = () => session.observeUnprompted({
    part: () => {},
    turn() {
      const aborted = new AbortController();
      const record: Seen = { parts: [], aborted, done: Promise.resolve(), driven: false };
      turns.push(record);
      return {
        emit: (part) => record.parts.push(part), abortSignal: aborted.signal,
        drive(control) { record.driven = true; record.done = control.done; },
      };
    },
  });
  const prompted: HarnessV1StreamPart[] = [];
  const prompt = async () => {
    const control = await session.doPromptTurn({ prompt: { role: "user", content: [{ type: "text", text: "Hi" }] }, tools: [], skills: [], emit: (part) => prompted.push(part) });
    await control.done;
  };
  return { session, requests, turns, observe, prompt, prompted, push: (change: object) => push(change) };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean) {
  for (let i = 0; i < 500 && !condition(); i++) await sleep(2);
}
const say = (text: string) => ({ sessionUpdate: "agent_message_chunk", messageId: "agent-1", content: { type: "text", text } });
const state = (value: string, stopReason?: string) => ({ sessionUpdate: "state_update", state: value, stopReason });
const texts = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => part.type === "text-delta" ? [part.delta] : []).join("");

test("ACP v2 streams agent-initiated foreground work into the host's unprompted turn", async () => {
  const world = await observed(2);
  world.observe();
  await world.prompt();
  world.push(state("running"));
  world.push(say("Following up"));
  world.push(state("idle", "end_turn"));
  await until(() => world.turns[0]?.parts.some((part) => part.type === "finish") ?? false);
  expect(world.turns).toHaveLength(1);
  expect(texts(world.turns[0].parts)).toBe("Following up");
  expect(world.turns[0].parts[0]).toMatchObject({ type: "stream-start" });
  expect(world.turns[0].parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  await world.turns[0].done;
  expect(world.turns[0].driven).toBe(true);
  expect(texts(world.prompted)).toBe("");
  // A later prompt still works: the autonomous turn left nothing behind.
  await world.prompt();
  expect(world.turns).toHaveLength(1);
  await world.session.doDestroy();
});

test("ACP v2 turns started by the agent fail on an error stop reason and cancel when the host aborts them", async () => {
  const world = await observed(2);
  world.observe();
  await world.prompt();
  world.push(state("running"));
  world.push(state("idle", "error"));
  await until(() => world.turns[0]?.parts.some((part) => part.type === "finish") ?? false);
  expect(world.turns[0].parts.some((part) => part.type === "error")).toBe(true);
  expect(world.turns[0].parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "error" } });
  world.push(state("running"));
  await until(() => world.turns.length === 2);
  world.turns[1].aborted.abort();
  await until(() => world.requests.some(({ method }) => method === "session/cancel"));
  expect(world.requests.filter(({ method }) => method === "session/cancel")).toHaveLength(1);
  expect(world.turns[1].parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "interrupted" } });
  world.push(state("idle", "cancelled"));
  await world.session.doDestroy();
});

test("ACP v2 never opens a turn for an idle or repeated snapshot, or for content with no running state", async () => {
  const world = await observed(2);
  world.observe();
  await world.prompt();
  world.push(state("idle", "end_turn"));
  world.push(state("idle", "end_turn"));
  world.push(state("unknown"));
  world.push(say("Nobody asked"));
  world.push({ sessionUpdate: "tool_call", toolCallId: "t", title: "Run", kind: "execute" });
  world.push({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed" });
  world.push(state("idle"));
  await sleep(40);
  expect(world.turns).toHaveLength(0);
  await world.session.doDestroy();
});

test("ACP v2 resume replay and a missing observer open nothing", async () => {
  const replayed = await observed(2, { resume: true, replay: [state("running"), say("Earlier"), state("idle", "end_turn"), state("running")] });
  replayed.observe();
  await replayed.prompt();
  expect(replayed.turns).toHaveLength(0);
  await replayed.session.doDestroy();
  const unobserved = await observed(2);
  await unobserved.prompt();
  unobserved.push(state("running"));
  unobserved.push(say("Alone"));
  unobserved.push(state("idle", "end_turn"));
  await sleep(40);
  expect(unobserved.turns).toHaveLength(0);
  await unobserved.session.doDestroy();
});

test("ACP v1 streams out-of-prompt content into an unprompted turn that ends after the quiet period", async () => {
  const world = await observed(1, { quietMs: 40 });
  world.observe();
  await world.prompt();
  await sleep(60);
  world.push(say("Back"));
  world.push({ sessionUpdate: "tool_call", toolCallId: "t", title: "Sleep", kind: "execute", status: "in_progress" });
  await until(() => world.turns.length === 1);
  await sleep(120);
  // The unfinished tool call keeps the turn open past the quiet period.
  expect(world.turns[0].parts.some((part) => part.type === "finish")).toBe(false);
  world.push({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed", rawOutput: "done" });
  await until(() => world.turns[0].parts.some((part) => part.type === "finish"));
  expect(world.turns).toHaveLength(1);
  expect(texts(world.turns[0].parts)).toBe("Back");
  expect(world.turns[0].parts.some((part) => part.type === "tool-call")).toBe(true);
  expect(world.turns[0].parts.some((part) => part.type === "tool-result")).toBe(true);
  expect(world.turns[0].parts.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "stop" } });
  // Not a start: a lone tool update.
  world.push({ sessionUpdate: "tool_call_update", toolCallId: "old", status: "completed" });
  await sleep(60);
  expect(world.turns).toHaveLength(1);
  await world.session.doDestroy();
});

test("ACP v1 swallows the late chunks of a cancelled prompt and the replay of a loaded session", async () => {
  const cancelled = await observed(1, {
    quietMs: 80,
    onPrompt: (send, id) => send({ id, result: { stopReason: "cancelled" } }),
  });
  cancelled.observe();
  await cancelled.prompt();
  cancelled.push(say("late tail"));
  await sleep(50);
  expect(cancelled.turns).toHaveLength(0);
  await cancelled.session.doDestroy();
  const loaded = await observed(1, { quietMs: 20, resume: true, replay: [
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Earlier question" } },
    say("Earlier answer"),
  ] });
  loaded.observe();
  await loaded.prompt();
  await sleep(60);
  expect(loaded.turns).toHaveLength(0);
  expect(texts(loaded.prompted)).toBe("");
  await loaded.session.doDestroy();
});

test("ACP v1 content with no observer is dropped without error", async () => {
  const world = await observed(1, { quietMs: 10 });
  await world.prompt();
  await sleep(20);
  world.push(say("Alone"));
  await sleep(40);
  expect(world.turns).toHaveLength(0);
  await world.session.doDestroy();
});

const form = {
  type: "object",
  required: ["name", "env"],
  properties: {
    name: { type: "string", title: "Name", description: "What to call it" },
    env: { type: "string", title: "Environment", oneOf: [{ const: "stg", title: "Staging" }, { const: "prd", title: "Production", description: "Live" }] },
    tags: { type: "array", title: "Tags", items: { type: "string", enum: ["a", "b", "c"] }, minItems: 1, maxItems: 2 },
    ok: { type: "boolean", title: "Confirm" },
    size: { type: "integer", title: "Size" },
  },
};

/** An agent that, once prompted, asks `elicitation` (request 40) and ends its turn when the client has replied. */
function eliciting(version: 1 | 2, elicitation: Record<string, unknown>) {
  const peer = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    if (request.method === "initialize") reply(version === 1 ? { protocolVersion: 1, agentInfo: title } : { protocolVersion: 2, info: title });
    if (request.method === "session/new") reply({ sessionId: "native" });
    if (request.method === "session/prompt") {
      if (version === 2) {
        send({ method: "session/update", params: { sessionId: "native", update: { sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: "go" } } } });
        send({ method: "session/update", params: { sessionId: "native", update: { sessionUpdate: "state_update", state: "running" } } });
      }
      send({ id: 40, method: "elicitation/create", params: elicitation });
    }
    if (request.id === 40 && request.result) {
      if (version === 1) send({ id: requests().findLast(({ method }) => method === "session/prompt")?.id, result: { stopReason: "end_turn" } });
      else {
        send({ id: requests().findLast(({ method }) => method === "session/prompt")?.id, result: { messageId: "user-1" } });
        send({ method: "session/update", params: { sessionId: "native", update: { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" } } });
      }
    }
  });
  const requests = () => peer.requests;
  return peer;
}
const questionOf = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => (part.type === "raw" && isQuestionEvent(part.rawValue) ? [part.rawValue] : []))[0];
const answerOf = (requests: Rpc[]) => requests.find(({ id, result }) => id === 40 && result)?.result;

for (const version of [1, 2] as const) {
  test(`ACP v${version} advertises form elicitation to a session, not to a probe, and asks the user its form`, async () => {
    const { sandbox, requests } = eliciting(version, { mode: "form", sessionId: "native", message: "Set it up", requestedSchema: form });
    const harness = createAcpHarness({ ...profile, protocol: version });
    await harness.models(sandbox, "/work");
    const capabilities = (at: number) => requests.filter(({ method }) => method === "initialize")[at]?.params?.[version === 1 ? "clientCapabilities" : "capabilities"];
    expect(JSON.stringify(capabilities(0)) ?? "").not.toContain("elicitation");
    const session = await harness.doStart(start(sandbox));
    const parts: HarnessV1StreamPart[] = [];
    const control = await session.doPromptTurn({ prompt: "go", tools: [], skills: [], emit: (part) => parts.push(part) });
    expect(requests.filter(({ method }) => method === "initialize").map((_, at) => capabilities(at)).some((each) => JSON.stringify(each)?.includes('"elicitation":{"form":{}}'))).toBe(true);
    while (!questionOf(parts)) await new Promise((resolve) => setTimeout(resolve, 1));
    const asked = questionOf(parts);
    expect(asked.questions).toEqual([
      { id: "name", header: "Name", question: "What to call it", options: [], multiSelect: false, allowCustom: true, required: true },
      { id: "env", header: "Environment", question: "Set it up", options: [{ label: "Staging" }, { label: "Production", description: "Live" }], multiSelect: false, allowCustom: false, required: true },
      { id: "tags", header: "Tags", question: "Set it up", options: [{ label: "a" }, { label: "b" }, { label: "c" }], multiSelect: true, allowCustom: false, required: true, maxSelections: 2 },
      { id: "ok", header: "Confirm", question: "Set it up", options: [{ label: "Yes" }, { label: "No" }], multiSelect: false, allowCustom: false, required: false },
      { id: "size", header: "Size", question: "Set it up", options: [], multiSelect: false, allowCustom: true, required: false },
    ]);
    asked.reply({ answers: { name: "demo", env: "Production", tags: ["a", "c"], ok: "Yes", size: "3" } });
    await control.done;
    expect(answerOf(requests)).toEqual({ action: "accept", content: { name: "demo", env: "prd", tags: ["a", "c"], ok: true, size: 3 } });
    await session.doDestroy();
  });
}

test("ACP elicitation: a skipped form is cancelled, and a mode or field Koi cannot ask, or a form for another session, is declined", async () => {
  const skipped = eliciting(1, { mode: "form", sessionId: "native", message: "Name it", requestedSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } });
  const harness = createAcpHarness({ ...profile, protocol: 1 });
  const session = await harness.doStart(start(skipped.sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ prompt: "go", tools: [], skills: [], emit: (part) => parts.push(part) });
  while (!questionOf(parts)) await new Promise((resolve) => setTimeout(resolve, 1));
  questionOf(parts).reply({ cancelled: true });
  await control.done;
  expect(answerOf(skipped.requests)).toEqual({ action: "cancel" });
  await session.doDestroy();

  for (const elicitation of [
    { mode: "url", sessionId: "native", message: "Sign in", elicitationId: "e1", url: "https://example.test" },
    { mode: "form", sessionId: "native", message: "Pick", requestedSchema: { type: "object", properties: { x: { type: "object" } } } },
    { mode: "form", sessionId: "other", message: "Name it", requestedSchema: { type: "object", properties: { name: { type: "string" } } } },
  ]) {
    const refused = eliciting(1, elicitation);
    const open = await createAcpHarness({ ...profile, protocol: 1 }).doStart(start(refused.sandbox));
    const seen: HarnessV1StreamPart[] = [];
    await (await open.doPromptTurn({ prompt: "go", tools: [], skills: [], emit: (part) => seen.push(part) })).done;
    expect(answerOf(refused.requests)).toEqual({ action: "decline" });
    expect(questionOf(seen)).toBeUndefined();
    await open.doDestroy();
  }
});

for (const version of [1, 2] as const) {
  test(`ACP v${version} interrupts with session/cancel and the next prompt is a turn of its own: each ends once, the new one after the cancel`, async () => {
    let held: number | undefined;
    let prompts = 0;
    const { sandbox, requests } = acpSandbox((request, send) => {
      const reply = (result: unknown) => send({ id: request.id, result });
      const update = (change: object) => send({ method: "session/update", params: { sessionId: "native", update: change } });
      if (request.method === "initialize") reply(version === 1 ? { protocolVersion: 1, agentInfo: title } : { protocolVersion: 2, info: title });
      if (request.method === "session/new") reply({ sessionId: "native" });
      if (request.method === "session/prompt" && ++prompts === 1) {
        // The first turn works until it is cancelled.
        if (version === 1) held = request.id;
        else {
          update({ sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: "one" } });
          reply({ messageId: "user-1" });
          update({ sessionUpdate: "state_update", state: "running" });
        }
        return;
      }
      if (request.method === "session/cancel") {
        if (version === 1) send({ id: held, result: { stopReason: "cancelled" } });
        else update({ sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
      }
      if (request.method === "session/prompt") {
        update({ sessionUpdate: "agent_message_chunk", messageId: "agent-2", content: { type: "text", text: "Second" } });
        if (version === 1) reply({ stopReason: "end_turn" });
        else {
          update({ sessionUpdate: "user_message_chunk", messageId: "user-2", content: { type: "text", text: "two" } });
          reply({ messageId: "user-2" });
          update({ sessionUpdate: "state_update", state: "running" });
          update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
        }
      }
    });
    const session = await createAcpHarness({ ...profile, protocol: version }).doStart(start(sandbox));
    const first: HarnessV1StreamPart[] = [];
    const stop = new AbortController();
    const interrupted = await session.doPromptTurn({ prompt: "one", tools: [], skills: [], abortSignal: stop.signal, emit: (part) => first.push(part) });
    // ACP has no way to read a message now: the host stops the turn and sends it as its own.
    expect(interrupted.deliverNow).toBeUndefined();
    await until(() => requests.some(({ method }) => method === "session/prompt"));
    stop.abort();
    await interrupted.done;
    const second: HarnessV1StreamPart[] = [];
    await (await session.doPromptTurn({ prompt: "two", tools: [], skills: [], emit: (part) => second.push(part) })).done;
    const methods = requests.map(({ method }) => method).filter((method) => method === "session/prompt" || method === "session/cancel");
    expect(methods).toEqual(["session/prompt", "session/cancel", "session/prompt"]);
    expect(first.filter((part) => part.type === "finish")).toHaveLength(1);
    expect(first.at(-1)).toMatchObject({ finishReason: { unified: "interrupted" } });
    expect(second.filter((part) => part.type === "finish")).toHaveLength(1);
    expect(second.at(-1)).toMatchObject({ finishReason: { unified: "stop" } });
    expect(second.find((part) => part.type === "text-delta")).toMatchObject({ delta: "Second" });
    await session.doDestroy();
  });
}

test("an agent's tool calls reach the stream as the views' tools: drawn once their input is known, edits with their diff, an unknown kind as other", async () => {
  const world = await observed(1, { quietMs: 40 });
  world.observe();
  await world.prompt();
  await sleep(60);
  world.push(say("Working"));
  // A bare first update waits for the one that says what the command is.
  world.push({ sessionUpdate: "tool_call", toolCallId: "c", title: "bash", kind: "execute", status: "pending", rawInput: {} });
  world.push({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "in_progress", title: "Run tests", rawInput: { command: "bun test" } });
  world.push({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "completed", rawOutput: { output: "ok\n", metadata: { exit: 0 } } });
  world.push({ sessionUpdate: "tool_call", toolCallId: "e", title: "edit", kind: "edit", status: "in_progress", locations: [{ path: "/work/a.ts" }] });
  world.push({ sessionUpdate: "tool_call_update", toolCallId: "e", status: "completed", content: [{ type: "diff", path: "/work/a.ts", oldText: "a", newText: "b" }] });
  world.push({ sessionUpdate: "tool_call", toolCallId: "x", title: "Beam up", kind: "teleport", status: "completed" });
  await until(() => world.turns[0]?.parts.some((part) => part.type === "finish") ?? false);
  const calls = world.turns[0].parts.flatMap((part) => (part.type === "tool-call" ? [part] : []));
  expect(calls.map(({ toolCallId, toolName, dynamic }) => [toolCallId, toolName, dynamic])).toEqual([["c", "bash", false], ["e", "edit", false], ["x", "acp:other", true]]);
  expect(calls.map(({ input }) => JSON.parse(input))).toEqual([
    { command: "bun test" },
    { file_path: "/work/a.ts", old_string: "a", new_string: "b" },
    { title: "Beam up", subject: "Beam up" },
  ]);
  const results = world.turns[0].parts.flatMap((part) => (part.type === "tool-result" ? [part.result] : []));
  expect(results[0]).toEqual({ output: "ok\n", exitCode: 0 });
  await world.session.doDestroy();
});
