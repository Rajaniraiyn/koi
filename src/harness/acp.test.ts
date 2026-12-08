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
