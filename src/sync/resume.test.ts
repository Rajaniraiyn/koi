// A mirror's resume is answered with the chat's messages and, while the turn runs, its chunks to replay. A turn's log closes
// before the host's chat has read its last chunks: an answer given then has no stream, and must not carry a reply short of its end.
import { expect, test } from "nsh/test";
import { defineHarness, finishTurn, noHostTools, startTurn, subagentPart } from "../harness/define";
import { createHost } from "../host";
import { deferred } from "../lib/deferred";
import { connect, serve } from ".";
import { loopback } from "./loopback";
import { until } from "./testing";

const rounds = 30;

/** A turn that says `rounds` texts, each with a subagent record to validate, and ends, all on one gate. */
function brisk(count = rounds, burst = count) {
  const go = deferred<void>();
  /** Resolved the moment the agent has said its last word and finished: the turn's log is closing, and the chat has yet to read its end. */
  const ended = deferred<void>();
  const harness = defineHarness("brisk", () => ({
    async promptTurn(options) {
      startTurn(options, "brisk");
      const { emit } = options;
      const done = (async () => {
        await go.promise;
        for (let round = 0; round < count; round++) {
          emit({ type: "tool-call", toolCallId: `r${round}`, toolName: "Agent", input: JSON.stringify({ description: `Task ${round}` }), providerExecuted: true });
          emit(subagentPart(`r${round}`, { status: "running", prompt: `Task ${round}` }));
          emit({ type: "text-start", id: `m${round}` });
          emit({ type: "text-delta", id: `m${round}`, delta: `main ${round} ` });
          emit({ type: "text-end", id: `m${round}` });
          // A long turn comes in bursts, a task apart, so the chat keeps up between them and no one burst stalls the engine.
          if ((round + 1) % burst === 0 && round + 1 < count) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        finishTurn(emit, { unified: "stop", raw: "stop" });
        ended.resolve();
      })();
      return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  return { harnesses: { "claude-code": { harness }, codex: { harness } }, go, ended };
}

const texts = (messages: { parts: { type: string }[] }[]) => messages.at(-1)?.parts.filter((part) => part.type === "text").length ?? 0;

test("a resume answered as the turn ends carries the whole reply, whenever in the chat's catching up it comes", async () => {
  // Each pass asks after one more turn of the event loop than the last: some land while the chat still reads the turn.
  for (let hops = 0; hops < 60; hops++) {
    const script = brisk();
    const host = createHost("desk", "desk", script.harnesses);
    await host.addWorkspace("/work");
    const session = await host.createSession("/work");
    await host.send(session, "go");
    script.go.resolve();
    for (let hop = 0; hop < hops; hop++) await Promise.resolve();
    const answer = await host.resume(session);
    // Streaming, the replay brings the reply; not, the messages are all of it.
    if (!answer.stream) expect(texts(answer.messages)).toBe(rounds);
    await answer.stream?.cancel();
  }
});

test("a mirror that takes a lease as its turn ends keeps the reply", async () => {
  const script = brisk();
  const host = createHost("desk", "desk", script.harnesses);
  const [here, there] = loopback();
  serve(host, here, () => "token");
  const mirror = await connect(there, "token");
  await mirror.addWorkspace("/work");
  const session = await mirror.createSession("/work");
  const chat = mirror.chat(session);
  const stay = mirror.retainChat(session);
  await mirror.send(session, "go");
  script.go.resolve();
  const output = mirror.retainOutput(session, "tool");
  await until(() => chat.status === "ready" && texts(chat.messages) === rounds);
  output();
  stay();
  mirror.close();
});

/** A turn of `long` rounds in bursts of `burst`: the last burst is read by the chat after the turn's log has closed. */
const [long, burst] = [200, 40];

/** A resume asked while the turn's log is closed and the chat is still reading its end: the wait, held open by the chat's own work. */
async function waiting() {
  const script = brisk(long, burst);
  const host = createHost("desk", "desk", script.harnesses);
  await host.addWorkspace("/work");
  const session = await host.createSession("/work");
  await host.send(session, "go");
  script.go.resolve();
  await script.ended.promise;
  for (let hop = 0; hop < 10; hop++) await Promise.resolve();
  // The window is open: the agent is through and the log closes with the whole turn in it, while the chat has the last burst to read.
  expect(host.chat(session).status).not.toBe("ready");
  const outcome = host.resume(session).then(
    async (answer) => (await answer.stream?.cancel(), "answered"),
    () => "refused",
  );
  for (let hop = 0; hop < 10; hop++) await Promise.resolve();
  expect(host.chat(session).status).not.toBe("ready");
  return { host, session, outcome };
}

test("a resume waiting on the end of a turn is refused when its session is removed meanwhile", async () => {
  const { host, session, outcome } = await waiting();
  await host.removeSession(session);
  // Not the chat's end, which the removed session never announces: the removal itself lets the resume go.
  expect(await outcome).toBe("refused");
});

test("a resume waiting on the end of a turn settles when the host closes its agents meanwhile", async () => {
  const { host, outcome } = await waiting();
  host.closeAgents();
  expect(["answered", "refused"]).toContain(await outcome);
});
