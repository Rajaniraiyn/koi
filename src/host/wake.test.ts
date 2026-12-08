import { SessionStore } from "koi-store";
import { expect, test } from "nsh/test";
import { defineHarness, finishTurn, noHostTools, startTurn } from "../harness/define";
import { sleep } from "../lib/sleep";
import { echoHarnesses, until } from "../sync/testing";
import { createHost, type LocalHost } from ".";
import { type AgentMessage, subagentRun, wakeOf } from "./messages";
import { sessionStore } from "./session-store";
import { wakePrompt } from "./wake";

const textOf = (message?: AgentMessage) => message?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("|");
const roles = (messages: AgentMessage[]) => messages.map((message) => message.role);
const woken = (messages: AgentMessage[]) => messages.flatMap((message) => wakeOf(message) ?? []);
const settled = (host: LocalHost, id: string) => host.chat(id).status === "ready" && host.sessions().every((session) => !session.background);

/** A host whose session runs Codex's echo, which does not wake its agent itself: the host does, when allowed. */
async function codexHost(wake: boolean) {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  await host.setAgent(id, "codex");
  if (wake) await host.setDefaults({ agents: { codex: { options: { wakeOnBackground: true } } } });
  return { host, id, chat: host.chat(id) };
}

test("the agent's own reply to one finished run is led by a marker naming it", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/background");
  await until(() => chat.messages.length === 3 && settled(host, id));

  expect(roles(chat.messages)).toEqual(["user", "assistant", "assistant"]);
  const reply = chat.messages[2];
  expect(reply.parts[0]?.type).toBe("data-wake");
  expect(wakeOf(reply)).toMatchObject({ cause: "subagent", runs: [{ toolCallId: "bg1", name: "Audit the migrations", status: "done" }] });
  expect(wakeOf(reply)?.at).toBeGreaterThan(0);
  expect(textOf(reply)).toBe("The audit found one migration that touches users.");
  // The turn that launched it is no wake.
  expect(wakeOf(chat.messages[1])).toBeUndefined();
});

test("runs that end before the agent's reply begins are one marker", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/background 2 together");
  await until(() => chat.messages.length === 3 && settled(host, id));
  expect(woken(chat.messages).length).toBe(1);
  expect(woken(chat.messages)[0]).toMatchObject({ cause: "subagent", runs: [
    { toolCallId: "bg1", name: "Audit the migrations", status: "done" },
    { toolCallId: "bg2", name: "Review the tests", status: "done" },
  ] });
  expect(textOf(chat.messages[2])).toContain("The review found two tests that miss a case.");
});

test("three agents ending at different times wake the agent three times, each reply with its own marker", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/background 3");
  await until(() => chat.messages.length === 5 && settled(host, id));
  expect(roles(chat.messages)).toEqual(["user", "assistant", "assistant", "assistant", "assistant"]);
  expect(woken(chat.messages).map(({ runs }) => runs.map(({ toolCallId }) => toolCallId))).toEqual([["bg1"], ["bg2"], ["bg3"]]);
  expect(chat.messages.slice(2).map((message) => textOf(message))).toEqual([
    "The audit found one migration that touches users.",
    "The review found two tests that miss a case.",
    "The check found one stale page.",
  ]);
  // Each reply's marker is its first part, and the runs' own replies still hold their records.
  expect(chat.messages.slice(2).every((message) => message.parts[0]?.type === "data-wake")).toBe(true);
  expect(subagentRun(chat.messages, "bg3")?.info?.status).toBe("done");
});

test("a run that failed is marked as failed", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "/background fail");
  await until(() => chat.messages.length === 3 && settled(host, id));
  expect(wakeOf(chat.messages[2])?.runs).toMatchObject([{ toolCallId: "bg1", name: "Audit the migrations", status: "failed" }]);
});

test("a turn the agent starts for a reason the host cannot tell has cause agent and no runs", async () => {
  let speak = () => {};
  const harness = defineHarness("sleeper", (_start, _resumed, events) => ({
    async promptTurn(options) {
      startTurn(options, "sleeper");
      finishTurn(options.emit, { unified: "stop", raw: "stop" });
      speak = () => {
        const sink = events.unprompted.turn();
        if (!sink) return;
        startTurn({ ...sink, tools: [], skills: [] }, "sleeper");
        sink.drive({ done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools });
        sink.emit({ type: "text-start", id: "w" });
        sink.emit({ type: "text-delta", id: "w", delta: "I thought of something." });
        sink.emit({ type: "text-end", id: "w" });
        finishTurn(sink.emit, { unified: "stop", raw: "stop" });
      };
      return { done: Promise.resolve(), submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  const host = createHost("desk", "desk", { "claude-code": { harness }, codex: { harness } });
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "hello");
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  speak();
  await until(() => chat.messages.length === 3 && chat.status === "ready");
  expect(wakeOf(chat.messages[2])).toMatchObject({ cause: "agent", runs: [] });
  expect(chat.messages[2].parts[0]?.type).toBe("data-wake");
  expect(textOf(chat.messages[2])).toBe("I thought of something.");
});

test("Codex does not wake: with the setting off, a finished run starts no turn", async () => {
  const { host, id, chat } = await codexHost(false);
  await host.send(id, "/background quiet");
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  await until(() => subagentRun(chat.messages, "bg1")?.info?.status === "done");
  await sleep(250);
  expect(chat.messages.length).toBe(2);
  expect(chat.status).toBe("ready");
  expect(woken(chat.messages)).toEqual([]);
});

test("Codex wakes when allowed: one host-started turn, marked, naming the run and its report, shown as no user message", async () => {
  const { host, id, chat } = await codexHost(true);
  await host.send(id, "/background quiet");
  await until(() => chat.messages.length === 3);
  expect(roles(chat.messages)).toEqual(["user", "assistant", "assistant"]);
  const reply = chat.messages[2];
  expect(wakeOf(reply)).toMatchObject({ cause: "subagent", runs: [{ toolCallId: "bg1", name: "Audit the migrations", status: "done" }] });
  expect(reply.parts[0]?.type).toBe("data-wake");
  // The prompt is the host's note to the agent: the echo repeats it, and no user message carries it.
  await until(() => textOf(chat.messages[2])?.includes("One migration touches users.") === true);
  expect(chat.messages.some((message) => message.role === "user" && textOf(message)?.includes("Background agent"))).toBe(false);
  await host.approve(id, "a", "allow");
  await until(() => settled(host, id));
  expect(chat.messages.length).toBe(3);
});

test("Codex wakes serialized: runs ending during a wake turn are one later wake, and never run beside it", async () => {
  const { host, id, chat } = await codexHost(true);
  await host.send(id, "/background 3 quiet");
  await until(() => chat.messages.length === 3);
  expect(woken(chat.messages).map(({ runs }) => runs.map(({ toolCallId }) => toolCallId))).toEqual([["bg1"]]);
  // The wake turn waits for approval while the other two end.
  await until(() => subagentRun(chat.messages, "bg3")?.info?.status === "done");
  expect(chat.messages.length).toBe(3);
  expect(host.sessions().find((session) => session.id === id)?.status).not.toBe("ready");
  await host.approve(id, "a", "allow");
  await until(() => chat.messages.length === 4);
  expect(woken(chat.messages).map(({ runs }) => runs.map(({ toolCallId }) => toolCallId))).toEqual([["bg1"], ["bg2", "bg3"]]);
  await host.approve(id, "a", "allow");
  await until(() => settled(host, id));
  await sleep(150);
  expect(chat.messages.length).toBe(4);
});

test("Codex wakes only an idle session: a prompt of the user's takes the place of the wake", async () => {
  const { host, id, chat } = await codexHost(true);
  await host.send(id, "/background quiet");
  await until(() => chat.status === "ready" && chat.messages.length === 2);
  // The user's turn is running when the run ends; it is the one the agent hears of the run in.
  await host.send(id, "hello");
  await until(() => chat.messages.length === 4);
  await until(() => subagentRun(chat.messages, "bg1")?.info?.status === "done");
  await host.approve(id, "a", "allow");
  await until(() => settled(host, id));
  await sleep(250);
  expect(roles(chat.messages)).toEqual(["user", "assistant", "user", "assistant"]);
  expect(woken(chat.messages)).toEqual([]);
});

test("the wake prompt names each run, its end and its report, clipped", () => {
  const long = "x".repeat(3000);
  const prompt = wakePrompt([
    { toolCallId: "a", name: "Audit", status: "done", report: "One migration." },
    { toolCallId: "b", name: "Review", status: "failed", report: long },
    { toolCallId: "c", name: "Check", status: "stopped" },
  ]);
  expect(prompt).toContain("Background agents finished");
  expect(prompt).toContain("- Audit (done): One migration.");
  expect(prompt).toContain("- Check (stopped)\n");
  expect(prompt).toContain(`- Review (failed): ${"x".repeat(1500)}…`);
  expect(prompt).not.toContain("x".repeat(1501));
});

test("a marker is saved with its reply, and a restored session still has it", async () => {
  const scope = "wake-saved";
  const store = sessionStore(scope, SessionStore.inMemory());
  const host = createHost(scope, "desk", echoHarnesses, undefined, store);
  await host.ready;
  const id = await host.createSession("/work");
  const release = host.retainChat(id);
  await host.send(id, "/background");
  await until(() => host.chat(id).messages.length === 3 && settled(host, id));
  await sleep(600);
  const saved = await store.page(id);
  expect(saved.messages.length).toBe(3);
  expect(wakeOf(saved.messages[2])).toMatchObject({ cause: "subagent", runs: [{ toolCallId: "bg1", status: "done" }] });
  release();

  const reopened = createHost(scope, "desk", echoHarnesses, undefined, store);
  const hold = reopened.retainChat(id);
  try {
    await reopened.ready;
    const chat = reopened.chat(id);
    await until(() => chat.messages.length === 3);
    expect(chat.messages[2].parts[0]?.type).toBe("data-wake");
    expect(wakeOf(chat.messages[2])?.runs.map(({ name }) => name)).toEqual(["Audit the migrations"]);
  } finally {
    hold();
  }
});
