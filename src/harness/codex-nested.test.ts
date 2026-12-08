// Agents that spawn agents, on a fake `codex app-server` (never a real one): a spawned agent's own spawns are runs of that
// agent, linked by the thread that spawned them, and what each thread does is its own run's.
import type { HarnessV1StreamPart } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { createCodex } from "./codex";
import type { SandboxSession } from "./sandbox";
import { isSubagentEvent, nestedParent, type SubagentEvent } from "./define";

type Message = { id?: number; method?: string; params?: any; result?: any };

/** A sandbox whose `codex app-server` runs `serve`: it gets each JSON-RPC message and sends news with `send`. */
function fakeAppServer(serve: (message: Message, send: (message: Message) => void) => void) {
  const encoder = new TextEncoder();
  const spawn = async () => {
    let output!: ReadableStreamDefaultController<Uint8Array>;
    const send = (message: Message) => output.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
    const decoder = new TextDecoder();
    let buffer = "";
    return {
      stdout: new ReadableStream<Uint8Array>({ start: (controller) => void (output = controller) }),
      stderr: new ReadableStream<Uint8Array>(),
      stdin: new WritableStream<Uint8Array>({
        write(bytes) {
          const lines = (buffer + decoder.decode(bytes)).split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines.filter(Boolean)) serve(JSON.parse(line), send);
        },
      }),
      wait: () => new Promise<{ exitCode: number }>(() => {}),
      kill: async () => {},
    };
  };
  return { sandbox: { spawn } as unknown as SandboxSession };
}

const start = (sandbox: SandboxSession) => ({ sessionId: "s", sandboxSession: sandbox, sessionWorkDir: "/w" });
const at = (threadId: string, turnId: string) => ({ threadId, turnId });
const spawnOf = (id: string, sender: string, receivers: string[] = [], status = "inProgress") => ({
  type: "collabAgentToolCall", id, tool: "spawnAgent", senderThreadId: sender, prompt: `Do ${id}`, model: "gpt-x", reasoningEffort: null, agentsStates: {}, status, receiverThreadIds: receivers,
});
const threadStarted = (id: string, parentThreadId: string, nickname: string) => ({ method: "thread/started", params: { thread: { id, parentThreadId, agentNickname: nickname, agentRole: null } } });
const said = (thread: string, turn: string, item: string, text: string) => ({ method: "item/completed", params: { ...at(thread, turn), item: { type: "agentMessage", id: item, text } } });
const turnEnded = (thread: string, turn: string, status = "completed") => ({ method: "turn/completed", params: { threadId: thread, turn: { id: turn, status, error: null } } });

const runs = (parts: HarnessV1StreamPart[]): SubagentEvent[] => parts.flatMap((part) => (part.type === "raw" && isSubagentEvent(part.rawValue) ? [part.rawValue] : []));
/** What each step's words were and which run they belong to. */
const wordsBy = (parts: HarnessV1StreamPart[]) => parts.flatMap((part) => (part.type === "text-delta" ? [[part.delta, nestedParent(part)]] : []));

/** One main turn on `th1` in which `script` has the server say what it will. */
async function turn(script: (send: (message: Message) => void) => void) {
  const { sandbox } = fakeAppServer((message, send) => {
    if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex_cli_rs/1.2.3" } });
    if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "th1", name: null }, model: "gpt-x" } });
    if (message.method === "turn/start") {
      send({ id: message.id, result: { turn: { id: "tu1" } } });
      script(send);
    }
  });
  const session = await createCodex().doStart(start(sandbox));
  const parts: HarnessV1StreamPart[] = [];
  const control = await session.doPromptTurn({ prompt: "go", tools: [], skills: [], emit: (part) => parts.push(part) });
  await control.done;
  await session.doDestroy();
  return parts;
}

test("an agent a spawned agent spawns is a run of that agent, its thread's words its own", async () => {
  const parts = await turn((send) => {
    send({ method: "item/started", params: { ...at("th1", "tu1"), item: spawnOf("sp1", "th1") } });
    send(threadStarted("th2", "th1", "child"));
    // The child's thread spawns one of its own.
    send({ method: "item/started", params: { ...at("th2", "tu2"), item: spawnOf("sp2", "th2") } });
    send(threadStarted("th3", "th2", "grandchild"));
    send(said("th3", "tu3", "m3", "deep"));
    send(said("th2", "tu2", "m2", "middle"));
    send({ method: "item/completed", params: { ...at("th2", "tu2"), item: spawnOf("sp2", "th2", ["th3"], "completed") } });
    send({ method: "item/completed", params: { ...at("th1", "tu1"), item: spawnOf("sp1", "th1", ["th2"], "completed") } });
    send(turnEnded("th3", "tu3"));
    send(turnEnded("th2", "tu2"));
    send(turnEnded("th1", "tu1"));
  });
  const starts = runs(parts).filter((run) => run.status === "running" && run.prompt);
  expect(starts.map(({ toolCallId, parentRunId }) => [toolCallId, parentRunId])).toEqual([["sp1", undefined], ["sp2", "sp1"]]);
  expect(wordsBy(parts)).toEqual([["deep", "sp2"], ["middle", "sp1"]]);
  // Its spawn call is a step of the agent that made it.
  const calls = parts.flatMap((part) => (part.type === "tool-call" ? [[part.toolCallId, nestedParent(part)]] : []));
  expect(calls).toEqual([["sp1", undefined], ["sp2", "sp1"]]);
  // What ended each, and only it.
  const done = runs(parts).filter((run) => run.status === "done").map((run) => run.toolCallId);
  expect(done).toEqual(["sp2", "sp1"]);
});

test("agents spawned by the main agent and by its child at about the same time stay each its spawner's", async () => {
  const parts = await turn((send) => {
    send({ method: "item/started", params: { ...at("th1", "tu1"), item: spawnOf("sp1", "th1") } });
    // The main agent asks for another before the first's thread is known: both wait for their threads.
    send({ method: "item/started", params: { ...at("th1", "tu1"), item: spawnOf("sp3", "th1") } });
    send(threadStarted("th2", "th1", "child"));
    send({ method: "item/started", params: { ...at("th2", "tu2"), item: spawnOf("sp2", "th2") } });
    // The child's own thread is the next to start: it is the child's, not the main agent's second.
    send(threadStarted("th3", "th2", "grandchild"));
    send(threadStarted("th4", "th1", "sibling"));
    send(said("th3", "tu3", "m3", "from the grandchild"));
    send(said("th4", "tu4", "m4", "from the sibling"));
    send(turnEnded("th3", "tu3"));
    send(turnEnded("th4", "tu4"));
    send(turnEnded("th2", "tu2"));
    send(turnEnded("th1", "tu1"));
  });
  expect(wordsBy(parts)).toEqual([["from the grandchild", "sp2"], ["from the sibling", "sp3"]]);
  expect(runs(parts).filter((run) => run.prompt).map(({ toolCallId, parentRunId }) => [toolCallId, parentRunId])).toEqual([["sp1", undefined], ["sp3", undefined], ["sp2", "sp1"]]);
});

test("a child closing its own agent stops that run alone; the child ending before its agent changes the agent's run in no way", async () => {
  const parts = await turn((send) => {
    send({ method: "item/started", params: { ...at("th1", "tu1"), item: spawnOf("sp1", "th1") } });
    send(threadStarted("th2", "th1", "child"));
    send({ method: "item/started", params: { ...at("th2", "tu2"), item: spawnOf("sp2", "th2") } });
    send(threadStarted("th3", "th2", "grandchild"));
    // The child closes the grandchild.
    send({ method: "item/completed", params: { ...at("th2", "tu2"), item: { ...spawnOf("sp2", "th2", ["th3"], "completed") } } });
    send({ method: "item/completed", params: { ...at("th2", "tu2"), item: { type: "collabAgentToolCall", id: "cl1", tool: "closeAgent", senderThreadId: "th2", prompt: null, model: null, reasoningEffort: null, status: "completed", receiverThreadIds: ["th3"], agentsStates: { th3: { status: "shutdown", message: null } } } } });
    // It ends while its sibling spawn is still going.
    send({ method: "item/started", params: { ...at("th2", "tu2"), item: spawnOf("sp4", "th2") } });
    send(threadStarted("th5", "th2", "late"));
    send(turnEnded("th2", "tu2"));
    send(turnEnded("th1", "tu1"));
  });
  const events = runs(parts);
  expect(events.filter((run) => run.status === "stopped").map((run) => run.toolCallId)).toEqual(["sp2"]);
  // The child's end is its own; the agent still running under it is told nothing by the adapter (the host's tree stops it).
  expect(events.filter((run) => run.toolCallId === "sp1" && run.status === "done").length).toBe(1);
  expect(events.find((run) => run.toolCallId === "sp4" && run.prompt)?.parentRunId).toBe("sp1");
  // The turn's end leaves what is still running to go on: told once each, by its own id.
  expect(events.filter((run) => run.background).map((run) => run.toolCallId).sort()).toEqual(["sp4"]);
});
