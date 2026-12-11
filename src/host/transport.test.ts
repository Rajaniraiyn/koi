import { expect, test } from "nsh/test";
import type { HarnessV1Prompt } from "@ai-sdk/harness";
import { SessionStore } from "koi-store";
import { defineHarness, type Emit, finishTurn, noHostTools, promptContent, startTurn } from "../harness/define";
import { createNshSandbox } from "../harness/sandbox";
import { echoHarnesses, until } from "../sync/testing";
import { createHost } from ".";
import { Chat } from "./chat-state";
import { type AgentChunk, type AgentMessage, parentOf, subagentsIn } from "./messages";
import { errorText } from "./chunks";
import { sessionStore } from "./session-store";
import { harnessTransport } from "./transport";

test("a failed tool's error is a short message, never its data", () => {
  expect(errorText("String to replace not found in file.")).toBe("String to replace not found in file.");
  expect(errorText({ error: "Connection closed" })).toBe("Connection closed");
  expect(errorText({ message: "Timed out" })).toBe("Timed out");
  expect(errorText({ output: "# tsllvm", exitCode: 2, status: "failed" })).toBe("The tool failed");
  expect(errorText(["a"])).toBe("The tool failed");
  expect(errorText("  ")).toBe("The tool failed");
});

test("a call the user denied ends as the SDK's denied call, not as a failed one", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "hi");
  const bash = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => bash()?.state === "approval-requested");
  await host.approve(id, "a", "deny");
  await until(() => chat.status === "ready");
  expect(bash()?.state).toBe("output-denied");
});

test("a cold handoff reads older durable pages in order without widening the chat", async () => {
  const id = "long-session";
  const scope = "cold-handoff";
  const store = sessionStore(scope, SessionStore.inMemory());
  const messages: AgentMessage[] = Array.from({ length: 98 }, (_, index) => ({
    id: `message-${index}`,
    role: index % 2 ? "assistant" : "user",
    parts: [{ type: "text", text: `prior-${index}` }],
  }));
  await store.save({ id, agent: "claude-code", workspace: "/work", updated: 1, title: "Earlier work",
    permissionMode: "default", status: "ready", waiting: false, queue: [] }, undefined, undefined, undefined, messages);

  const calls: string[] = [];
  const harness = defineHarness("handoff-capture", () => ({
    async promptTurn(options) {
      calls.push(String(promptContent(options.prompt)));
      startTurn(options, "native");
      finishTurn(options.emit, { unified: "stop", raw: "stop" });
      return { done: Promise.resolve(), submitToolApproval: noHostTools, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  const reads: (number | undefined)[] = [];
  const host = createHost(scope, "desk", { ...echoHarnesses, codex: { harness } }, undefined, {
    ...store,
    page(session, before) {
      reads.push(before);
      return store.page(session, before);
    },
  });
  const release = host.retainChat(id);
  try {
    await host.selectModel(id, { agent: "codex", confirmed: { agent: "claude-code", model: null } });
    const chat = host.chat(id);
    expect(chat.messages.map(({ id }) => id)).toEqual(messages.slice(50).map(({ id }) => id));
    expect(reads).toEqual([undefined]);

    await host.send(id, "new-handoff-prompt");
    await until(() => calls.length === 1 && chat.status === "ready");
    const delivered = calls[0].split("\n\n");
    expect(delivered.filter((part) => part.startsWith("prior-") || part === "new-handoff-prompt"))
      .toEqual([...messages.map((_, index) => `prior-${index}`), "new-handoff-prompt"]);
    expect(reads).toEqual([undefined, 50, 2]);
    expect(host.historyBefore?.(id)).toBe(50);
    expect(chat.messages[0]?.id).toBe(messages[50].id);

    await host.send(id, "next");
    await until(() => calls.length === 2 && chat.status === "ready");
    expect(calls[1]).toBe("next");
    expect(reads).toEqual([undefined, 50, 2]);
  } finally {
    release();
    await host.removeSession(id);
  }
});

test("a subagent's steps are the reply's parts under its call, and its run a data part kept whole", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/agents");
  const parts = () => chat.messages.at(-1)?.parts ?? [];
  const asking = () => parts().find((part) => part.type === "tool-bash" && part.toolCallId === "b1" && part.state === "approval-requested");
  // Its command asks under it, as the main agent's would.
  await until(() => asking() !== undefined);
  const call = asking();
  expect(call && parentOf(call)).toBe("a1");
  await host.approve(id, "b1", "allow");
  await until(() => chat.status === "ready");
  const message = chat.messages.at(-1);
  if (!message) throw new Error("no reply");
  expect(message.parts.filter((part) => parentOf(part) === "a1").map((part) => part.type)).toEqual(["tool-read", "text", "tool-bash", "tool-bash", "tool-bash"]);
  const [claude, codex] = subagentsIn(message);
  expect(claude.info).toMatchObject({ status: "done", description: "Find the login bug", agentType: "Explore", usage: { totalTokens: 4200, toolUses: 4 } });
  expect(claude.info?.result).toBe("The login API answers **401**: the token is not sent.");
  expect(claude.info?.endedAt).toBeGreaterThanOrEqual(claude.info?.startedAt ?? Infinity);
  expect(codex.info).toMatchObject({ status: "done", result: "All tests pass." });
  expect(codex.steps.map((part) => part.type)).toEqual(["tool-bash", "text"]);
  // One part a run, replaced in place.
  expect(message.parts.filter((part) => part.type === "data-subagent").length).toBe(2);
});

test("a part about a call or a text the reply never started cannot end the turn short", async () => {
  // A result for a call this reply never saw, an approval before its call, words after their text ended: each would
  // fail the AI SDK's whole turn ("No tool invocation found"), every word after it lost.
  const stray = defineHarness("stray", () => ({
    async promptTurn(options) {
      const { emit } = options;
      startTurn(options, "stray");
      emit({ type: "text-start", id: "t" });
      emit({ type: "text-delta", id: "t", delta: "before " });
      emit({ type: "tool-result", toolCallId: "ghost", toolName: "bash", result: { stdout: "x", stderr: "", interrupted: false }, isError: false });
      emit({ type: "tool-input-delta", id: "nobody", delta: "{" });
      emit({ type: "text-delta", id: "t", delta: "after" });
      emit({ type: "text-end", id: "t" });
      emit({ type: "text-delta", id: "late", delta: "late" });
      emit({ type: "tool-approval-request", approvalId: "q", toolCallId: "asked" });
      let answer!: () => void;
      const done = new Promise<void>((resolve) => (answer = resolve)).then(() => finishTurn(emit, { unified: "stop", raw: "stop" }));
      return { done, submitToolApproval: async () => answer(), submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  const host = createHost("desk", "desk", { "claude-code": { harness: stray }, codex: { harness: stray } });
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "go");
  const parts = () => chat.messages.at(-1)?.parts ?? [];
  // The approval stands on a call of its own, and is answered.
  await until(() => parts().some((part) => part.type === "dynamic-tool" && part.state === "approval-requested"));
  await host.approve(id, "q", "allow");
  await until(() => chat.status !== "submitted" && chat.status !== "streaming");
  expect(chat.status).toBe("ready");
  expect(parts().flatMap((part) => (part.type === "text" ? [part.text] : []))).toEqual(["before after", "late"]);
  expect(parts().find((part) => "toolCallId" in part && part.toolCallId === "ghost")).toMatchObject({ state: "output-available" });
});

/**
 * A harness whose turns stream a word, then fail as `fail` says, and run on until told to stop: it records each
 * turn's prompt, whether it was told to stop, and every steer it was sent.
 */
function failing(fail: (emit: Emit) => Promise<void> | void) {
  const turns: { prompt: string; stopped: boolean }[] = [];
  const steers: HarnessV1Prompt[] = [];
  const harness = defineHarness("failing", () => ({
    async promptTurn(options) {
      const { emit } = options;
      const turn = { prompt: String(promptContent(options.prompt)), stopped: false };
      turns.push(turn);
      startTurn(options, "failing");
      emit({ type: "text-start", id: "t" });
      emit({ type: "text-delta", id: "t", delta: "working" });
      // Runs on until it is told to stop, as an agent whose turn failed part-way may.
      const done = new Promise<void>((resolve) => options.abortSignal?.addEventListener("abort", () => ((turn.stopped = true), resolve()), { once: true }));
      const failed = Promise.resolve().then(() => fail(emit));
      return { done: Promise.all([done, failed]).then(() => {}), submitToolApproval: async () => {}, submitUserMessage: async (message: HarnessV1Prompt) => void steers.push(message), submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  return { harness, turns, steers };
}

const hooks = { settings: () => ({}), onTitle: () => {}, onTurn: () => {} };

test("tool execution provenance and provider metadata survive the UI stream and replay", async () => {
  const harness = defineHarness("extension-fixture", () => ({
    async promptTurn({ emit }) {
      emit({ type: "text-start", id: "text", harnessMetadata: { fixture: { span: "t" } } });
      emit({ type: "text-delta", id: "text", delta: "One", harnessMetadata: { fixture: { sequence: 1 } } });
      emit({ type: "text-end", id: "text", harnessMetadata: { fixture: { final: true } } });
      emit({ type: "tool-input-start", id: "call", toolName: "bash", inputEncoding: "text", providerExecuted: false, dynamic: true,
        providerMetadata: { fixture: { origin: "extension" } } });
      emit({ type: "tool-call", toolCallId: "call", toolName: "bash", nativeName: "example-extension", input: "null",
        providerMetadata: { fixture: { inputVersion: 1 } } });
      emit({ type: "tool-approval-request", approvalId: "approval", toolCallId: "call" });
      let finish!: () => void;
      const done = new Promise<void>((resolve) => (finish = resolve));
      return {
        done, submitToolResult: noHostTools, submitUserMessage: async () => {},
        async submitToolApproval() {
          emit({ type: "tool-result", toolCallId: "call", toolName: "bash", result: { preview: true }, preliminary: true });
          emit({ type: "tool-result", toolCallId: "call", toolName: "bash", result: { value: 3 }, providerMetadata: { fixture: { resultVersion: 1 } } });
          finishTurn(emit, { unified: "stop", raw: "stop" });
          finish();
        },
      };
    },
    state: () => ({}),
    close() {},
  }), { builtinTools: echoHarnesses["claude-code"].harness.builtinTools });
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, hooks);
  const chat = new Chat("s", transport, () => {}, 0);
  const call = () => {
    const part = chat.messages.at(-1)?.parts.find((part) => part.type === "dynamic-tool" && part.toolCallId === "call");
    return part?.type === "dynamic-tool" ? part : undefined;
  };
  const sent = chat.sendMessage({ text: "go" });
  await until(() => call()?.state === "approval-requested");
  expect(call()?.approval?.descriptor).toEqual({ decisions: ["allow", "deny"] });
  await transport.approve("approval", "allow-session");
  expect(call()?.state).toBe("approval-requested");
  const replayed: AgentChunk[] = [];
  const replay = transport.replay()!.pipeTo(new WritableStream({ write: (part) => void replayed.push(part) }));
  await transport.approve("approval", "allow");
  await Promise.all([sent, replay]);
  expect(replayed.find((chunk) => chunk.type === "tool-input-start")).toMatchObject({ inputEncoding: "text" });
  expect(replayed.find((chunk) => chunk.type === "tool-approval-response")).toMatchObject({ providerExecuted: false });
  expect(replayed.find((chunk) => chunk.type === "tool-output-available")).toMatchObject({ providerExecuted: false, preliminary: true });
  expect(call()).toMatchObject({
    state: "output-available", input: null, output: { value: 3 }, providerExecuted: false,
    toolMetadata: { nativeName: "example-extension" },
    callProviderMetadata: { fixture: { origin: "extension", inputVersion: 1 } },
    resultProviderMetadata: { fixture: { resultVersion: 1 } },
  });
  expect(chat.messages.at(-1)?.parts.find((part) => part.type === "text")).toMatchObject({
    providerMetadata: { fixture: { span: "t", sequence: 1, final: true } },
  });
});

test("live option snapshots carry both the turn's requested model and the adapter model", async () => {
  const harness = defineHarness("options-fixture", (_start, _resumed, events) => {
    events.options([], "old-model");
    return {
      async promptTurn({ emit, model }) {
        events.options([], "old-model");
        events.options([], model);
        finishTurn(emit, { unified: "stop", raw: "stop" });
        return { done: Promise.resolve(), submitToolApproval: async () => {}, submitToolResult: noHostTools };
      },
      state: () => ({}),
      close() {},
    };
  });
  const seen: { requestedModel?: string; nativeModel?: string }[] = [];
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, {
    ...hooks, settings: () => ({ model: "new-model" }), onOptions: (_, context) => seen.push(context),
  });
  await new Chat("s", transport, () => {}, 0).sendMessage({ text: "go" });
  expect(seen).toEqual([
    { requestedModel: undefined, nativeModel: "old-model" },
    { requestedModel: "new-model", nativeModel: "old-model" },
    { requestedModel: "new-model", nativeModel: "new-model" },
  ]);
});

test("an older native option snapshot preserves a newer session edit and still reports other changes", async () => {
  const first = Promise.withResolvers<{ report(): void; finish(): void }>();
  const requests: unknown[] = [];
  const depth = (value: string) => ({ id: "depth", label: "Depth", kind: "choice" as const, value,
    choices: [{ id: "brief", label: "Brief" }, { id: "thorough", label: "Thorough" }] });
  const tools = (value: boolean) => ({ id: "tools", label: "Tools", kind: "switch" as const, value });
  const harness = defineHarness("configurable", (_start, _resumed, events) => ({
    async promptTurn(options) {
      requests.push(options.options?.depth);
      startTurn(options, "native");
      const done = Promise.withResolvers<void>();
      const finish = () => {
        finishTurn(options.emit, { unified: "stop", raw: "stop" });
        done.resolve();
      };
      if (requests.length === 1) {
        events.options([depth("brief"), tools(false)], options.model);
        first.resolve({ report: () => events.options([depth("brief"), tools(true)], options.model), finish });
      } else {
        events.options([depth("brief"), tools(false)], options.model);
        finish();
      }
      return { done: done.promise, submitToolApproval: noHostTools, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }), { discoverOptions: async () => [depth("brief"), tools(false)] });
  const host = createHost("options-desk", "desk", { ...echoHarnesses, opencode: { harness } });
  await host.setDefaults({ agent: "opencode", agents: { opencode: { model: "native", options: { depth: "brief" } } } });
  const id = await host.createSession("/work");
  const shown = () => host.sessions().find((session) => session.id === id)?.nativeOptions;
  await host.send(id, "first");
  const { report, finish } = await first.promise;
  try {
    await host.setHarnessOption(id, "depth", "thorough");
    report();
    expect(shown()).toEqual([depth("thorough"), tools(true)]);
  } finally {
    finish();
  }

  await until(() => host.chat(id).status === "ready");
  await host.send(id, "next");
  await until(() => requests.length === 2 && host.chat(id).status === "ready");
  expect(requests).toEqual(["brief", "thorough"]);
  expect(shown()).toEqual([depth("brief"), tools(false)]);
});

test("a turn that errs part-way ends there: no longer running, its harness stopped, its readers closed", async () => {
  const { harness, turns } = failing((emit) => emit({ type: "error", error: new Error("The agent crashed") }));
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, hooks);
  const chat = new Chat("s", transport, () => {}, 0);
  void chat.sendMessage({ text: "go" });
  await until(() => turns.length === 1 && chat.status === "error");
  expect(transport.running()).toBe(false);
  expect(turns[0].stopped).toBe(true);
  expect(transport.replay()).toBe(null);
  expect(chat.error?.message).toBe("The agent crashed");
  // A steer has no turn to join.
  expect(await transport.steer("more")).toBe(false);
});

test("a turn whose harness fails mid-turn ends with its error, as one that errs does", async () => {
  const { harness, turns } = failing(() => new Promise((_, reject) => setTimeout(() => reject(new Error("The CLI exited")), 30)));
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, hooks);
  const chat = new Chat("s", transport, () => {}, 0);
  void chat.sendMessage({ text: "go" });
  // A reader that follows the turn live (a mirror) sees it end too.
  await until(() => transport.running());
  const mirror = transport.replay();
  if (!mirror) throw new Error("no turn to replay");
  const read: string[] = [];
  const following = mirror.pipeTo(new WritableStream({ write: (chunk) => void read.push(chunk.type) }));
  await until(() => chat.status === "error");
  await following;
  expect(transport.running()).toBe(false);
  expect(turns[0].stopped).toBe(true);
  expect(read.at(-1)).toBe("error");
  expect(chat.messages.at(-1)?.parts.find((part) => part.type === "text")).toMatchObject({ text: "working" });
});

test("cancelling a waiting replay reader preserves another reader's backlog through turn completion", async () => {
  const pendingTurn = Promise.withResolvers<() => void>();
  const harness = defineHarness("replay-fixture", () => ({
    async promptTurn(options) {
      const { emit } = options;
      startTurn(options, "replay");
      emit({ type: "text-start", id: "t" });
      emit({ type: "text-delta", id: "t", delta: "first" });
      const done = Promise.withResolvers<void>();
      pendingTurn.resolve(() => {
        for (const delta of ["second", "third", "last"]) emit({ type: "text-delta", id: "t", delta });
        emit({ type: "text-end", id: "t" });
        finishTurn(emit, { unified: "stop", raw: "stop" });
        done.resolve();
      });
      return { done: done.promise, submitToolApproval: noHostTools, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, hooks);
  const sent = new Chat("s", transport, () => {}, 0).sendMessage({ text: "go" });
  const finish = await pendingTurn.promise;
  const reader = transport.replay()?.getReader();
  const delayed = transport.replay();
  if (!reader || !delayed) throw new Error("no turn to replay");
  for (;;) {
    const next = await reader.read();
    if (next.done) throw new Error("replay ended before the first delta");
    if (next.value.type === "text-delta") break;
  }
  const waiting = reader.read();
  await reader.cancel();
  expect((await waiting).done).toBe(true);

  finish();
  await sent;
  const received: string[] = [];
  await delayed.pipeTo(new WritableStream({ write: (chunk) => { if (chunk.type === "text-delta") received.push(chunk.delta); } }));
  // What it fell behind on comes whole, its buffered deltas joined.
  expect(received.join("")).toBe("firstsecondthirdlast");
  expect(received.length).toBeLessThan(4);
});

test("after a turn errs, the next message starts a turn of its own rather than steering the dead one", async () => {
  const { harness, turns, steers } = failing((emit) => emit({ type: "error", error: new Error("The agent crashed") }));
  const host = createHost("desk", "desk", { "claude-code": { harness }, codex: { harness } });
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "first");
  await until(() => chat.status === "error");
  await host.send(id, "second");
  await until(() => turns.length === 2);
  expect(turns.map((turn) => turn.prompt)).toEqual(["first", "second"]);
  expect(steers).toEqual([]);
});

test("a stopped turn ends at once, and its harness is told to stop", async () => {
  const { harness, turns } = failing(() => {});
  const transport = harnessTransport(harness, { sandboxSession: createNshSandbox({ workDir: "/" }), sessionWorkDir: "/work" }, hooks);
  const chat = new Chat("s", transport, () => {}, 0);
  void chat.sendMessage({ text: "go" });
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "text") === true);
  await chat.stop();
  expect(transport.running()).toBe(false);
  await until(() => turns[0].stopped);
  expect(chat.status).toBe("ready");
});
