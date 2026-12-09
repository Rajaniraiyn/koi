// An ACP agent's process is the host's to close when its session is idle, and to start again from the agent's own
// continuation: a fake agent that counts its processes, over the real adapter and the host's transport.
import { expect, test } from "nsh/test";
import { createAcpHarness } from "./acp";
import { Chat } from "../host/chat-state";
import { harnessTransport } from "../host/transport";
import { acpSandbox, profile, start, title } from "./acp-testing";
import type { SandboxSession, WritableProcess } from "./sandbox";
import type { HostToolSpec } from "../host/tools";
import { sleep } from "../lib/sleep";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await sleep(10);
  expect(check()).toBe(true);
};

const delegate: HostToolSpec = { name: "delegate_task", description: "Start one child agent.", inputSchema: { type: "object", properties: {} } };
/** An endpoint that serves nothing: only that the agent was told of one matters here. */
const quietListener = () => ({ port: 4242, next: () => new Promise<null>(() => {}), respond() {}, dispose() {} });

function agent() {
  const fixture = acpSandbox((request, send) => {
    const reply = (result: unknown) => send({ id: request.id, result });
    if (request.method === "initialize") reply({ protocolVersion: 1, agentInfo: title, agentCapabilities: { mcpCapabilities: { http: true }, loadSession: true } });
    if (request.method === "session/new") reply({ sessionId: "native", configOptions: [] });
    if (request.method === "session/load") reply({ configOptions: [] });
    if (request.method === "session/prompt") {
      send({ method: "session/update", params: { sessionId: "native", update: { sessionUpdate: "agent_message_chunk", messageId: "a", content: { type: "text", text: "done" } } } });
      reply({ stopReason: "end_turn" });
    }
  });
  /** The processes it started, which a test can end as a crash would. */
  const processes: WritableProcess[] = [];
  const sandbox = { spawn: async (options: Parameters<SandboxSession["spawn"]>[0]) => {
    const process = await (fixture.sandbox.spawn as (options: unknown) => Promise<WritableProcess>)(options);
    processes.push(process);
    return process;
  } } as unknown as SandboxSession;
  const methods = () => fixture.requests.flatMap(({ method }) => (method ? [method] : []));
  return { ...fixture, sandbox, processes, methods };
}

/** `grace`: ms the session may idle; `"never"` turns it off. */
function transportOf(fake: ReturnType<typeof agent>, grace: number | "never" = 30) {
  const resumes: unknown[] = [];
  const transport = harnessTransport(createAcpHarness({ ...profile, protocol: 1 }), start(fake.sandbox), {
    id: "koi",
    settings: () => ({ model: undefined, permissionMode: "default" }),
    idleMs: () => (grace === "never" ? undefined : grace),
    onTitle: () => {},
    onTurn: () => {},
    onResumeState: (state) => void resumes.push(state.data),
  });
  const chat = new Chat("koi", transport, () => {}, 0);
  const send = async (text: string) => {
    await chat.sendMessage({ text });
    transport.releaseTurn();
  };
  return { transport, chat, send, resumes };
}

test("an idle ACP session's agent process is killed, and the next prompt loads the same native session in a new one", async () => {
  const fake = agent();
  const { transport, chat, send } = transportOf(fake);
  await send("one");
  expect(fake.spawned()).toBe(1);
  expect(fake.closed()).toBe(0);
  await until(() => fake.closed() === 1);
  expect(transport.open).toBe(false);
  expect(chat.messages.length).toBe(2);
  await send("two");
  expect(fake.spawned()).toBe(2);
  expect(fake.methods().filter((method) => method === "session/new")).toHaveLength(1);
  const load = fake.requests.find(({ method }) => method === "session/load");
  expect(load?.params).toMatchObject({ sessionId: "native", cwd: "/work" });
  expect(chat.messages.length).toBe(4);
  transport.close();
  await until(() => fake.closed() === 2);
});

test("with the grace off an ACP session keeps its process until it is closed", async () => {
  const fake = agent();
  const { transport, send } = transportOf(fake, "never");
  await send("one");
  await sleep(100);
  expect(fake.closed()).toBe(0);
  transport.close();
  await until(() => fake.closed() === 1);
});

test("an agent that dies while idle leaves no state behind: the next prompt starts another and resumes the session", async () => {
  const fake = agent();
  const { transport, chat, send } = transportOf(fake, "never");
  await send("one");
  await fake.processes[0].kill();
  await sleep(30);
  await send("two");
  expect(fake.spawned()).toBe(2);
  expect(fake.requests.some(({ method }) => method === "session/load")).toBe(true);
  expect(chat.messages.length).toBe(4);
  transport.close();
});

test("a resumed ACP session does not get its instructions again", async () => {
  const fake = agent();
  const harness = createAcpHarness({ ...profile, protocol: 1, listen: quietListener });
  const prompt = async (session: Awaited<ReturnType<typeof harness.doStart>>, text: string) => {
    const control = await session.doPromptTurn({ prompt: text, instructions: "Delegate with `delegate_task`.", tools: [delegate], skills: [], emit: () => {} });
    await control.done;
  };
  const first = await harness.doStart(start(fake.sandbox));
  await prompt(first, "one");
  const state = first.resumeState!();
  await first.doDestroy();
  const second = await harness.doStart({ ...start(fake.sandbox), resumeFrom: state });
  await prompt(second, "two");
  const texts = fake.requests.filter(({ method }) => method === "session/prompt").map(({ params }) => JSON.stringify(params?.prompt));
  expect(texts[0]).toContain("koi_instructions");
  expect(texts[1]).not.toContain("koi_instructions");
  await second.doDestroy();
});
