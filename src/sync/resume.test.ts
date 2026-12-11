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
function brisk() {
  const go = deferred<void>();
  const harness = defineHarness("brisk", () => ({
    async promptTurn(options) {
      startTurn(options, "brisk");
      const { emit } = options;
      const done = (async () => {
        await go.promise;
        for (let round = 0; round < rounds; round++) {
          emit({ type: "tool-call", toolCallId: `r${round}`, toolName: "Agent", input: JSON.stringify({ description: `Task ${round}` }), providerExecuted: true });
          emit(subagentPart(`r${round}`, { status: "running", prompt: `Task ${round}` }));
          emit({ type: "text-start", id: `m${round}` });
          emit({ type: "text-delta", id: `m${round}`, delta: `main ${round} ` });
          emit({ type: "text-end", id: `m${round}` });
        }
        finishTurn(emit, { unified: "stop", raw: "stop" });
      })();
      return { done, submitToolApproval: async () => {}, submitToolResult: noHostTools };
    },
    state: () => ({}),
    close() {},
  }));
  return { harnesses: { "claude-code": { harness }, codex: { harness } }, go };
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
